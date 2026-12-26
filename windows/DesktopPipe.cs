using System.Diagnostics;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace YuriTV;

// Keep the original origin for saved preferences. All its WebView2 requests,
// including workers, terminate here. The child never binds a TCP socket.
internal sealed class DesktopPipe(Process child) : IDisposable
{
    internal const string Origin = "http://127.0.0.1:48763/";
    readonly Dictionary<string,NamedPipeServerStream> active = new();
    readonly CancellationTokenSource closed = new();
    readonly SemaphoreSlim input = new(1);
    public void Dispose()
    {
        closed.Cancel();
        foreach (var stream in active.Values) stream.Dispose();
        active.Clear();
    }

    bool picking;

    public void Attach(CoreWebView2 core, IWin32Window owner, bool allowDriverSelection)
    {
        core.AddWebResourceRequestedFilter(Origin+"*", CoreWebView2WebResourceContext.All,
                                          CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += async (_, e) =>
        {
            var pending = e.GetDeferral();
            try
            {
                var env = core.Environment;
                // Set a response before yielding. A disposed window must never
                // let an unfinished pull fall through to a real network request.
                e.Response = env.CreateWebResourceResponse(null,503,"Yuri TV closed","");
                var request = e.Request;
                var uri = new Uri(request.Uri);
                var path = uri.PathAndQuery;
                var method = request.Method;
                string Header(string name) => request.Headers.Contains(name) ? request.Headers.GetHeader(name) : "";
                var origin = Header("Origin");
                var site = Header("Sec-Fetch-Site");
                bool api = path.StartsWith("/api/", StringComparison.Ordinal);
                if (!request.Uri.StartsWith(Origin, StringComparison.Ordinal) ||
                    method is not ("GET" or "HEAD" or "POST") ||
                    (api && Header("X-Yuri") != "Studio") ||
                    (method=="POST" && (!api || Header("Content-Type")!="application/json")) ||
                    ((api || path.StartsWith("/recording?")) &&
                     (!core.Source.StartsWith(Origin, StringComparison.Ordinal) ||
                      (site != "" && site != "same-origin") || (origin != "" && origin != Origin.TrimEnd('/')))))
                {
                    e.Response = env.CreateWebResourceResponse(null,403,"Forbidden","");
                    return;
                }
                if (path.StartsWith("/api/read/") || path.StartsWith("/api/close/"))
                {
                    string key = path.Split('/').Last();
                    if (!active.TryGetValue(key, out var stream))
                    {
                        e.Response = env.CreateWebResourceResponse(null,204,"No Content","");
                        return;
                    }
                    int size = 0;
                    byte[] bytes = new byte[128*1024];
                    try
                    {
                        if (path.StartsWith("/api/read/"))
                        {
                            using var wait = CancellationTokenSource.CreateLinkedTokenSource(closed.Token);
                            wait.CancelAfter(TimeSpan.FromSeconds(24));
                            size = await stream.ReadAsync(bytes, wait.Token);
                        }
                    }
                    finally
                    {
                        if (size == 0 && active.Remove(key)) stream.Dispose();
                    }
                    e.Response = env.CreateWebResourceResponse(new MemoryStream(bytes,0,size,false),200,"OK",
                        "Content-Type: application/octet-stream\r\nCache-Control: no-store");
                    return;
                }
                string body = "";
                if (method=="POST")
                {
                    using var content = request.Content;
                    if (content.Length > 16384) throw new InvalidDataException();
                    using var reader = new StreamReader(content, Encoding.UTF8);
                    body = reader.ReadToEnd();
                }
                string? selectedDriver = null;
                if (allowDriverSelection && method == "POST" && path == "/api/receiver")
                {
                    using var doc = JsonDocument.Parse(body);
                    var root = doc.RootElement;
                    if (root.TryGetProperty("action", out var action) && action.GetString() == "chooseDriver")
                    {
                        // A web request may ask for a picker but cannot supply a DLL
                        // pathname. Never return the selected directory to the page.
                        if (picking) return;
                        picking = true;
                        try
                        {
                            await Task.Yield(); // Leave the WebView2 callback before showing a modal.
                            if (closed.IsCancellationRequested) return;
                            using var picker = new OpenFileDialog {
                                Title = root.TryGetProperty("lang", out var lang) && lang.GetString() == "ja"
                                    ? "信頼できる BonDriver を選択" : "Choose a trusted BonDriver",
                                Filter = "BonDriver (x64, x86)|BonDriver*.dll",
                                CheckFileExists = true, RestoreDirectory = true, AddToRecent = false
                            };
                            if (picker.ShowDialog(owner) == DialogResult.OK) selectedDriver = picker.FileName;
                            else body = "{\"action\":\"state\"}";
                        }
                        finally { picking = false; }
                    }
                }
                e.Response = await Request(env, method, path, body, Header("Range"), selectedDriver);
            }
            catch (Exception ex) when (ex is not OutOfMemoryException)
            {
                if (!closed.IsCancellationRequested)
                    e.Response = core.Environment.CreateWebResourceResponse(null,503,ex.GetType().Name,"");
            }
            finally { pending.Complete(); }
        };
    }

    async Task<CoreWebView2WebResourceResponse> Request(CoreWebView2Environment env, string method,
                                                        string path, string body, string range, string? selectedDriver)
    {
        var id = Guid.NewGuid().ToString("N");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(closed.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        var pipe = new NamedPipeServerStream("YuriTV-"+id, PipeDirection.In, 1, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly, 256*1024, 0);
        bool retained = false;
        try
        {
            var line = JsonSerializer.Serialize(new { id, method, path, body, range, selectedDriver });
            var connected = pipe.WaitForConnectionAsync(token);
            await input.WaitAsync(token);
            try { await child.StandardInput.WriteLineAsync(line.AsMemory(), token); }
            finally { input.Release(); }
            await connected;
            var prefix = new byte[4];
            await pipe.ReadExactlyAsync(prefix,token);
            int length = BitConverter.ToInt32(prefix);
            if (length is <=0 or >16384) throw new InvalidDataException();
            var meta = new byte[length];
            await pipe.ReadExactlyAsync(meta,token);
            using var doc = JsonDocument.Parse(meta);
            int code = doc.RootElement[0].GetInt32();
            var headers = doc.RootElement[1].Deserialize<Dictionary<string,string>>()!;
            headers["X-Content-Type-Options"] = "nosniff";
            headers["X-Frame-Options"] = "DENY";
            headers["Referrer-Policy"] = "no-referrer";
            headers["Cross-Origin-Resource-Policy"] = "same-origin";
            headers["Cache-Control"] = "no-store";
            Stream data = new MemoryStream();
            if (headers.GetValueOrDefault("Content-Type")=="video/mp2t")
            {
                if (headers.ContainsKey("Content-Disposition"))
                    data = pipe; // WebView2 reads the finite TS download.
                else
                {
                    headers["X-Studio-Stream"] = id;
                    active.Add(id,pipe);
                }
                retained = true;
            }
            else
            {
                await pipe.CopyToAsync(data,token);
                data.Position = 0;
            }
            string raw = string.Join("\r\n",headers.Select(h => h.Key+": "+h.Value));
            return env.CreateWebResourceResponse(data,code,code<400?"OK":"Error",raw);
        }
        finally { if (!retained) pipe.Dispose(); }
    }
}
