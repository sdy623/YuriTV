using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace YuriTV;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        // A private relay is a child of an existing Studio session, not a
        // second viewer. Never activate the UI or start WebView2 for this job.
        if (args.Length != 0 && args[0] == "--receiver-relay")
        {
            if (args.Length == 2) StudioRelay.Run(args[1]);
            return;
        }
        ApplicationConfiguration.Initialize();
        using var activate = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\LibreYuriTV.Studio.Activate");
        using var instance = new Mutex(true, @"Local\LibreYuriTV.Studio", out bool first);
        if (!first)
        {
            if (!args.Contains("--check")) activate.Set();
            else
            {
                Environment.ExitCode = 2;
                if (!args.Contains("--quiet")) MessageBox.Show("Close Yuri TV after recordings finish, then run the check again.", "Yuri TV Check");
            }
            return;
        }
        using var studio = new StudioWindow(args);
        var listener = ThreadPool.RegisterWaitForSingleObject(activate, (_, _) =>
        {
            if (!studio.IsHandleCreated || studio.IsDisposed) return;
            studio.BeginInvoke(() =>
            {
                if (studio.WindowState == FormWindowState.Minimized)
                    studio.WindowState = FormWindowState.Normal;
                studio.Reopen();
            });
        }, null, Timeout.Infinite, false);
        try { Application.Run(studio); }
        finally { listener.Unregister(null); }
    }
}

internal sealed class StudioWindow : Form
{
    const string Title = "Yuri TV";
    static readonly string Root = Path.Combine(AppContext.BaseDirectory, "Studio");
    WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = LaunchSurface.Ink };
    LaunchSurface? launch;
    readonly string[] options;
    Process? receiver;
    DesktopPipe? bridge;
    bool Checking => options.Contains("--check");
    bool closing, fullscreen, background, hold, leaving;
    public void Reopen()
    {
        if (background)
        {
            background = false;
            view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = LaunchSurface.Ink };
            AttachView();
            Show();
            Start(this, EventArgs.Empty);
        }
        if (!leaving) Activate();
    }

    async Task MonitorDvr(Process host)
    {
        while (!closing && await host.StandardOutput.ReadLineAsync() is string state)
        {
            if (state is not ("HOLD" or "FREE")) continue;
            hold = state == "HOLD";
            if (!hold && background && !closing) Close();
        }
        if (background && !closing) Close();
    }

    // A hard WebView disposal can release a deferred fetch to the default
    // network stack. Leave the document while its resource filter is alive.
    async Task LeaveDocument(CoreWebView2 core)
    {
        var done = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Loaded(object? sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            if (core.Source == "about:blank") done.TrySetResult(true);
        }
        try
        {
            await core.ExecuteScriptAsync("window.studioReceiver?.shutdown()");
            for (int i = 0; i < 75; i++)
            {
                await Task.Delay(30);
                if (await core.ExecuteScriptAsync("window.studioDrained") == "true") break;
            }
            core.NavigationCompleted += Loaded;
            core.Navigate("about:blank");
            await done.Task.WaitAsync(TimeSpan.FromSeconds(2));
        }
        catch (Exception ex) when (ex is TimeoutException or InvalidOperationException or COMException) { }
        finally
        {
            if (!closing)
            {
                bridge?.Dispose();
                bridge = null;
                view.Dispose();
                leaving = false;
                if (hold && receiver?.HasExited == false) { background = true; Hide(); }
                else Close();
            }
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if ((e.CloseReason is CloseReason.UserClosing or CloseReason.TaskManagerClosing) && !background && !closing &&
            bridge != null && view.CoreWebView2 is { } core)
        {
            e.Cancel = true;
            if (!leaving)
            {
                leaving = true;
                BeginInvoke(() => { _ = LeaveDocument(core); });
            }
            return;
        }
        if (hold && !background && e.CloseReason == CloseReason.UserClosing && receiver?.HasExited == false)
        {
            e.Cancel = true;
            background = true;
            Hide();
            bridge?.Dispose();
            view.Dispose();
            return;
        }
        base.OnFormClosing(e);
    }
    FormWindowState savedState;
    Rectangle savedBounds;

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    public StudioWindow(string[] args)
    {
        options = args;
        if (Checking) Environment.ExitCode = 1;
        Text = Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = LaunchSurface.Ink;
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(1600, area.Width * 9 / 10), Math.Min(960, area.Height * 9 / 10));
        MinimumSize = new Size(680, 450);
        AttachView();
        Shown += Start;
    }

    void AttachView()
    {
        Controls.Add(view);
        if (Checking || options.Contains("--offline")) return;
        launch = new LaunchSurface(Path.Combine(Root, "assets", "studio-launch.png"));
        Controls.Add(launch);
        launch.BringToFront();
        var cover = launch;
        view.Disposed += (_, _) => cover.Dispose();
    }

    async Task<Uri> StartReceiver()
    {
        if (receiver?.HasExited == false) return new Uri(DesktopPipe.Origin);
        var startup = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "Runtime", "python.exe"))
        {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true,
            ArgumentList = { "-B", "-X", "utf8", "receiver.py", "--desktop-host" }
        };
        if (Checking) startup.ArgumentList.Add("--check");
        startup.StandardInputEncoding = new System.Text.UTF8Encoding(false);
        receiver = Process.Start(startup) ?? throw new IOException("Unable to start the local receiver.");
        var ready = await receiver.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(10));
        if (ready != "READY") throw new IOException("Yuri TV could not load its receiver components. Reinstall the app.");
        _ = MonitorDvr(receiver);
        return new Uri(DesktopPipe.Origin);
    }

    async void Start(object? sender, EventArgs args)
    {
        int dark = 1;
        DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
        try
        {
            var file = Path.Combine(Root, "index.html");
            if (!File.Exists(file)) throw new IOException("Some files are missing. Keep the application folders beside Yuri TV.exe.");
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LibreYuriTV", "Studio", Checking ? "CheckWebView2" : "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            if (closing) return;
            var core = view.CoreWebView2;
            var settings = core.Settings;
            settings.AreDevToolsEnabled = settings.AreDefaultContextMenusEnabled = false;
            settings.IsStatusBarEnabled = settings.IsZoomControlEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsSwipeNavigationEnabled = false;
            settings.IsWebMessageEnabled = settings.AreHostObjectsAllowed = false;
            view.AllowExternalDrop = false;
            var origin = new Uri(file);
            if (Checking || !options.Contains("--offline"))
            {
                origin = await StartReceiver();
                if (closing) return;
                bridge = new DesktopPipe(receiver!);
                bridge.Attach(core, this, !Checking);
            }
            if (closing) return;
            if (origin.IsFile) Text = Title + " — Offline";
            core.NavigationStarting += (_, e) =>
                e.Cancel = leaving ? e.Uri != "about:blank" :
                    !Uri.TryCreate(e.Uri, UriKind.Absolute, out var next) ||
                    next.GetLeftPart(UriPartial.Path) != origin.GetLeftPart(UriPartial.Path);
            core.NewWindowRequested += (_, e) => e.Handled = true;
            // TS downloads must originate from the local recorder. Keep legacy WebM/MP4 exports.
            core.DownloadStarting += (_, e) =>
            {
                if (e.DownloadOperation.Uri.StartsWith("http://127.0.0.1:48763/recording?", StringComparison.Ordinal)
                    && e.ResultFilePath.EndsWith(".ts",StringComparison.OrdinalIgnoreCase)) return;
                e.Cancel = !e.DownloadOperation.Uri.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)
                    || !(e.ResultFilePath.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase)
                         || e.ResultFilePath.EndsWith(".webm", StringComparison.OrdinalIgnoreCase));
            };
            core.ContainsFullScreenElementChanged += (_, _) => SetFullscreen(core.ContainsFullScreenElement);
            core.ProcessFailed += (_, e) =>
            {
                if (!closing && !background && e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited
                    or CoreWebView2ProcessFailedKind.RenderProcessExited)
                {
                    MessageBox.Show(this, "The viewer stopped. Reopen Yuri TV.", Title);
                    Close();
                }
            };
            var entry = options.Contains("--tv") ? "#living" : "#home";
            if (origin.IsFile)
            {
                core.Navigate(origin.AbsoluteUri + entry);
                view.Focus();
                return;
            }
            var opening = view;
            var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            void Loaded(object? _, CoreWebView2NavigationCompletedEventArgs result) => loaded.TrySetResult(result.IsSuccess);
            core.NavigationCompleted += Loaded;
            try
            {
                if (Checking) Text = Title + " — Playback Check";
                core.Navigate(origin.AbsoluteUri + entry);
                if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(15)))
                    throw new IOException("Yuri TV could not open the installed interface.");
            }
            finally
            {
                if (!opening.IsDisposed) core.NavigationCompleted -= Loaded;
            }
            if (leaving || closing || opening.IsDisposed) return;
            if (Checking)
            {
                await CheckPlayback(core);
                return;
            }
            // NavigationCompleted can precede the first composited frame by
            // hundreds of ms. Keep the original surface until the UI has
            // painted. Don't wait on the receiver, or on a minimised window.
            long deadline = Environment.TickCount64 + 1500;
            while (WindowState != FormWindowState.Minimized && Environment.TickCount64 < deadline)
            {
                if (leaving || closing || opening.IsDisposed) return;
                if (await core.ExecuteScriptAsync("window.studioSurfaceReady === true") == "true") break;
                await Task.Delay(24);
            }
            if (leaving || closing || opening.IsDisposed) return;
            opening.BringToFront();
            var ready = await core.ExecuteScriptAsync("window.studioEntrance?.()");
            if (leaving || closing || opening.IsDisposed) return;
            if (ready != "true") throw new IOException("Yuri TV could not start Home. Check the installed interface files.");
            launch?.Dispose();
            launch = null;
            view.Focus();
        }
        catch (Exception ex)
        {
            if (closing || leaving || background) return;
            var reason = ex is WebView2RuntimeNotFoundException
                ? "Install the Microsoft Edge WebView2 Runtime to open Yuri TV." : ex.Message;
            if (!Checking || !options.Contains("--quiet"))
                MessageBox.Show(this, reason, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    async Task CheckPlayback(CoreWebView2 core)
    {
        await core.ExecuteScriptAsync("""
            window.studioCheck = "Opening the decoder";
            (async()=>{
              const abort=new AbortController();
              const video=document.createElement('video');
              video.muted=true;
              video.style='position:fixed;inset:0;width:100%;height:100%;z-index:999999;background:black';
              document.body.append(video);
              const out=tsPlayer.open(video,1,abort.signal,msg=>window.studioCheck=msg);
              await out.init();
              window.studioCheck = "Reading the test stream";
              const response=await fetch('/check.ts');
              if(!response.ok||!response.headers.has('X-Studio-Stream'))throw Error("Test stream unavailable");
              out.play(response).catch(e=>{if(e.message!=='TS ended')window.studioCheck=e.message});
              const timer=setInterval(()=>{
                if(video.videoWidth>0 && video.wave.frames>=12 && video.wave.audio>=15){
                  clearInterval(timer);
                  window.studioCheck="PASS";
                  abort.abort();
                }
              },80);
            })().catch(e=>window.studioCheck=e.message);
            """);
        var until = Stopwatch.StartNew();
        string status;
        do
        {
            await Task.Delay(150);
            if (closing || leaving) return;
            status = await core.ExecuteScriptAsync("window.studioCheck");
            if (status == "\"PASS\"") break;
        } while (until.Elapsed < TimeSpan.FromSeconds(15));
        bool passed = status == "\"PASS\"";
        Environment.ExitCode = passed ? 0 : 1;
        if (!options.Contains("--quiet"))
            MessageBox.Show(this, passed
                ? "Passed: Yuri TV, private receiver link, TS video and AAC decoding.\nNo tuner or smart card was accessed."
                : "Playback check failed: " + status,
                Title + " • Playback Check", MessageBoxButtons.OK,
                passed ? MessageBoxIcon.Information : MessageBoxIcon.Error);
        Close();
    }

    void SetFullscreen(bool enabled)
    {
        if (closing || fullscreen == enabled) return;
        fullscreen = enabled;
        if (enabled)
        {
            var monitor = Screen.FromControl(this);
            savedState = WindowState;
            savedBounds = savedState == FormWindowState.Normal ? Bounds : RestoreBounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = monitor.Bounds;
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = savedBounds;
            WindowState = savedState;
        }
    }

    void StopReceiver()
    {
        if (receiver == null) return;
        receiver.StandardInput.Close();
        receiver.WaitForExit(1200);
        receiver.Dispose();
        receiver = null;
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        closing = true;
        view.Dispose();
        bridge?.Dispose();
        StopReceiver();
        base.OnFormClosed(e);
    }
}
