using System.Drawing.Drawing2D;

namespace YuriTV;

// A passive first frame while the private host and WebView initialise.
// Match #studioLaunch in CSS, in client coordinates at every display scale.
internal sealed class LaunchSurface : Control
{
    internal static readonly Color Ink = Color.FromArgb(6, 7, 11);
    readonly Image? plate;
    readonly System.Windows.Forms.Timer pulse = new() { Interval = 40 };
    readonly long started = Environment.TickCount64;

    public LaunchSurface(string path)
    {
        Dock = DockStyle.Fill;
        TabStop = false;
        BackColor = Ink;
        SetStyle(ControlStyles.Selectable, false);
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer |
                 ControlStyles.ResizeRedraw | ControlStyles.Opaque, true);
        // Don't turn a missing optional illustration into a boot failure.
        try { plate = Image.FromFile(path); }
        catch (Exception ex) when (ex is IOException or ArgumentException or OutOfMemoryException) { }
        pulse.Tick += (_, _) => Invalidate(Indicator);
        pulse.Start();
    }

    int PlateWidth => Math.Min(Width * 76 / 100, Height * 106 / 100);
    int Dot => Math.Max(2, PlateWidth / 160);
    Rectangle Indicator => new(Width / 2 - Dot * 6, Height / 2 + PlateWidth / 10, Dot * 12, Dot * 2);

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Ink);
        var w = PlateWidth;
        var h = w * 5 / 9;
        var bounds = new Rectangle((Width - w) / 2, (Height - h) / 2, w, h);
        if (plate != null && w > 0 && h > 0)
        {
            // Restore the gradient beneath the dots as well as the wordmark.
            // Timer paints are clipped to the small indicator, not a flat box.
            g.SetClip(e.ClipRectangle, CombineMode.Intersect);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(plate, bounds);
        }
        var elapsed = Environment.TickCount64 - started;
        if (elapsed < 450) return;
        bool animate = SystemInformation.IsMenuAnimationEnabled;
        if (!animate) pulse.Stop();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        for (int i = -1; i <= 1; ++i)
        {
            int a = animate ?
                130 + (int)(75 * Math.Sin(elapsed * .005 - i * 1.2)) : 135;
            using var brush = new SolidBrush(Color.FromArgb(a, 212, 223, 240));
            g.FillEllipse(brush, Width / 2 - Dot / 2 + i * 3 * Dot, Indicator.Y + Dot / 2, Dot, Dot);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            pulse.Dispose();
            plate?.Dispose();
        }
        base.Dispose(disposing);
    }
}
