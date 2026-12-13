using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace NowPlayingForXHelper
{
    internal sealed class NowPlayingSnapshot
    {
        public bool Playing;
        public string Title;
        public string Artist;
        public string Album;
        public string AppId;
        public long PositionMs;
        public long DurationMs;
        public string ArtworkDataUrl;
        public long UpdatedAt;
        public int Score;
        public List<NowPlayingSnapshot> Sessions;
    }

    internal static class Program
    {
        private const string ListenPrefix = "http://127.0.0.1:47321/";
        private const string MutexName = "Local\\NowPlayingForX_LocalMediaHelper";
        private const int MaxArtworkCacheEntries = 32;
        private const int MaxRawArtworkBytes = 2 * 1024 * 1024;
        private const int CompactArtworkThresholdBytes = 200 * 1024;

        private static readonly object CacheLock = new object();
        private static readonly Dictionary<string, string> ArtworkCache = new Dictionary<string, string>(StringComparer.Ordinal);
        private static readonly LinkedList<string> ArtworkOrder = new LinkedList<string>();

        private static readonly SemaphoreSlim RefreshGate = new SemaphoreSlim(1, 1);
        private static GlobalSystemMediaTransportControlsSessionManager _sessionManager;
        private static NowPlayingSnapshot _latestSnapshot;

        [STAThread]
        private static void Main()
        {
            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                using (var app = new TrayApp())
                {
                    if (!app.Start())
                    {
                        return;
                    }
                    Application.Run();
                }
            }
        }

        internal sealed class TrayApp : IDisposable
        {
            private readonly NotifyIcon _notifyIcon;
            private readonly Icon _trayIcon;
            private readonly ToolStripMenuItem _trackMenuItem;
            private readonly HttpListener _listener;
            private readonly CancellationTokenSource _cts;
            private readonly System.Windows.Forms.Timer _refreshTimer;
            private bool _disposed;

            [DllImport("user32.dll", SetLastError = true)]
            private static extern bool DestroyIcon(IntPtr hIcon);

            private IntPtr _iconHandle = IntPtr.Zero;

            public TrayApp()
            {
                _cts = new CancellationTokenSource();
                _listener = new HttpListener();
                _listener.Prefixes.Add(ListenPrefix);

                _trayIcon = CreateMusicNoteIcon(out _iconHandle);

                var menu = new ContextMenuStrip();
                _trackMenuItem = new ToolStripMenuItem("Idle (no media playing)");
                _trackMenuItem.Enabled = false;
                var openItem = new ToolStripMenuItem("Open http://127.0.0.1:47321/now-playing", null, delegate
                {
                    try { System.Diagnostics.Process.Start("http://127.0.0.1:47321/now-playing"); } catch { }
                });
                var exitItem = new ToolStripMenuItem("Exit", null, delegate { Exit(); });
                menu.Items.Add(_trackMenuItem);
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add(openItem);
                menu.Items.Add(exitItem);

                _notifyIcon = new NotifyIcon();
                _notifyIcon.Icon = _trayIcon;
                _notifyIcon.Text = "Now Playing for X — Idle";
                _notifyIcon.ContextMenuStrip = menu;
                _notifyIcon.Visible = true;

                _refreshTimer = new System.Windows.Forms.Timer();
                _refreshTimer.Interval = 3000;
                _refreshTimer.Tick += async delegate
                {
                    try
                    {
                        var snap = await ReadNowPlayingAsync();
                        UpdateTray(snap);
                    }
                    catch
                    {
                    }
                };
            }

            public bool Start()
            {
                try
                {
                    _listener.Start();
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "Failed to start Now Playing helper on " + ListenPrefix + "\n\n" + ex.Message,
                        "Now Playing for X Helper",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return false;
                }

                Task.Run(delegate { return AcceptLoopAsync(_cts.Token); });
                Task.Run(async delegate
                {
                    try
                    {
                        var snap = await ReadNowPlayingAsync();
                        BeginUpdateTray(snap);
                    }
                    catch
                    {
                    }
                });
                _refreshTimer.Start();
                return true;
            }

            private void BeginUpdateTray(NowPlayingSnapshot snap)
            {
                try
                {
                    var strip = _notifyIcon.ContextMenuStrip;
                    if (strip != null && strip.IsHandleCreated)
                    {
                        strip.BeginInvoke(new Action(delegate { UpdateTray(snap); }));
                    }
                }
                catch
                {
                }
            }

            private void UpdateTray(NowPlayingSnapshot snap)
            {
                if (_disposed) return;

                string tooltip;
                string menuText;
                if (snap != null && !string.IsNullOrEmpty(snap.Title))
                {
                    string prefix = snap.Playing ? "♪ " : "Paused: ";
                    string artist = string.IsNullOrEmpty(snap.Artist) ? "" : " · " + snap.Artist;
                    tooltip = Truncate(prefix + snap.Title + artist, 63);
                    menuText = Truncate((snap.Playing ? "Playing: " : "Paused: ") + snap.Title + artist + (string.IsNullOrEmpty(snap.AppId) ? "" : " (" + snap.AppId + ")"), 120);
                }
                else
                {
                    tooltip = "Now Playing for X — Idle";
                    menuText = "Idle (no media playing)";
                }

                if (_notifyIcon.Text != tooltip)
                {
                    _notifyIcon.Text = tooltip;
                }
                if (_trackMenuItem.Text != menuText)
                {
                    _trackMenuItem.Text = menuText;
                }
            }

            private async Task AcceptLoopAsync(CancellationToken token)
            {
                while (!token.IsCancellationRequested && _listener.IsListening)
                {
                    HttpListenerContext ctx = null;
                    try
                    {
                        ctx = await _listener.GetContextAsync();
                    }
                    catch
                    {
                        if (token.IsCancellationRequested || !_listener.IsListening) break;
                        continue;
                    }

                    var captured = ctx;
                    Task ignored = Task.Run(delegate { return HandleRequestAsync(captured); });
                }
            }

            private async Task HandleRequestAsync(HttpListenerContext ctx)
            {
                try
                {
                    HttpListenerRequest req = ctx.Request;
                    HttpListenerResponse res = ctx.Response;
                    AddCorsHeaders(res);

                    if (string.Equals(req.HttpMethod, "OPTIONS", StringComparison.OrdinalIgnoreCase))
                    {
                        res.StatusCode = 204;
                        res.Close();
                        return;
                    }

                    string path = (req.Url != null ? req.Url.AbsolutePath : "/").TrimEnd('/');
                    if (string.IsNullOrEmpty(path)) path = "/";

                    if (!string.Equals(req.HttpMethod, "GET", StringComparison.OrdinalIgnoreCase))
                    {
                        WriteJson(res, 405, "{\"error\":\"method not allowed\"}");
                        return;
                    }

                    if (string.Equals(path, "/health", StringComparison.OrdinalIgnoreCase) || string.Equals(path, "/", StringComparison.OrdinalIgnoreCase))
                    {
                        WriteJson(res, 200, "{\"ok\":true}");
                        return;
                    }

                    if (string.Equals(path, "/now-playing", StringComparison.OrdinalIgnoreCase))
                    {
                        NowPlayingSnapshot snap = await ReadNowPlayingAsync();
                        BeginUpdateTray(snap);
                        WriteJson(res, 200, SerializeSnapshot(snap));
                        return;
                    }

                    WriteJson(res, 404, "{\"error\":\"not found\"}");
                }
                catch
                {
                    try
                    {
                        WriteJson(ctx.Response, 500, "{\"error\":\"internal error\"}");
                    }
                    catch
                    {
                    }
                }
            }

            private void Exit()
            {
                Dispose();
                Application.Exit();
            }

            public void Dispose()
            {
                if (_disposed) return;
                _disposed = true;
                try { _refreshTimer.Stop(); _refreshTimer.Dispose(); } catch { }
                try { _cts.Cancel(); } catch { }
                try { _listener.Stop(); _listener.Close(); } catch { }
                try { _notifyIcon.Visible = false; _notifyIcon.Dispose(); } catch { }
                try { _trayIcon.Dispose(); } catch { }
                if (_iconHandle != IntPtr.Zero)
                {
                    try { DestroyIcon(_iconHandle); } catch { }
                    _iconHandle = IntPtr.Zero;
                }
                try { _cts.Dispose(); } catch { }
            }
        }

        private static async Task<GlobalSystemMediaTransportControlsSessionManager> GetSessionManagerAsync()
        {
            if (_sessionManager != null) return _sessionManager;
            _sessionManager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask();
            return _sessionManager;
        }

        private static async Task<NowPlayingSnapshot> ReadNowPlayingAsync()
        {
            await RefreshGate.WaitAsync();
            try
            {
                GlobalSystemMediaTransportControlsSessionManager mgr = await GetSessionManagerAsync();
                if (mgr == null)
                {
                    _latestSnapshot = null;
                    return null;
                }

                IReadOnlyList<GlobalSystemMediaTransportControlsSession> sessions = mgr.GetSessions();
                if (sessions == null || sessions.Count == 0)
                {
                    _latestSnapshot = null;
                    return null;
                }

                GlobalSystemMediaTransportControlsSession current = mgr.GetCurrentSession();
                string currentAppId = current != null ? current.SourceAppUserModelId : null;

                var candidates = new List<NowPlayingSnapshot>();

                for (int i = 0; i < sessions.Count; i++)
                {
                    GlobalSystemMediaTransportControlsSession s = sessions[i];
                    if (s == null) continue;

                    GlobalSystemMediaTransportControlsSessionPlaybackInfo info;
                    try
                    {
                        info = s.GetPlaybackInfo();
                    }
                    catch
                    {
                        continue;
                    }
                    if (info == null) continue;

                    GlobalSystemMediaTransportControlsSessionPlaybackStatus status = info.PlaybackStatus;
                    if (status != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing &&
                        status != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused)
                    {
                        continue;
                    }

                    GlobalSystemMediaTransportControlsSessionMediaProperties props;
                    try
                    {
                        props = await s.TryGetMediaPropertiesAsync().AsTask();
                    }
                    catch
                    {
                        continue;
                    }
                    if (props == null || string.IsNullOrWhiteSpace(props.Title))
                    {
                        continue;
                    }

                    int score = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing ? 10 : 1;
                    if (!string.IsNullOrEmpty(currentAppId) &&
                        string.Equals(s.SourceAppUserModelId, currentAppId, StringComparison.OrdinalIgnoreCase))
                    {
                        score += 2;
                    }

                    bool isPlaying = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    string title = SafeTrim(props.Title);
                    string artist = SafeTrim(props.Artist);
                    string album = SafeTrim(props.AlbumTitle);
                    string appId = SafeTrim(s.SourceAppUserModelId);

                    long durationMs = 0;
                    long positionMs = 0;
                    try
                    {
                        GlobalSystemMediaTransportControlsSessionTimelineProperties tl = s.GetTimelineProperties();
                        if (tl != null)
                        {
                            double startMs = tl.StartTime.TotalMilliseconds;
                            double endMs = tl.EndTime.TotalMilliseconds;
                            double rawDuration = endMs > startMs ? (endMs - startMs) : endMs;
                            if (rawDuration > 0 && !double.IsNaN(rawDuration) && !double.IsInfinity(rawDuration))
                            {
                                durationMs = (long)Math.Round(rawDuration);
                            }

                            double rawPos = tl.Position.TotalMilliseconds - (endMs > startMs ? startMs : 0.0);
                            if (isPlaying && tl.LastUpdatedTime.Year >= 2000)
                            {
                                double elapsedMs = (DateTimeOffset.UtcNow - tl.LastUpdatedTime).TotalMilliseconds;
                                double rate = (info.PlaybackRate.HasValue && info.PlaybackRate.Value > 0)
                                    ? info.PlaybackRate.Value
                                    : 1.0;
                                if (elapsedMs > 0)
                                {
                                    rawPos += elapsedMs * rate;
                                }
                            }

                            if (double.IsNaN(rawPos) || double.IsInfinity(rawPos) || rawPos < 0) rawPos = 0;
                            if (durationMs > 0 && rawPos > durationMs) rawPos = durationMs;
                            positionMs = (long)Math.Round(rawPos);
                        }
                    }
                    catch
                    {
                    }

                    string artworkDataUrl = await GetArtworkDataUrlAsync(title, artist, album, props.Thumbnail);

                    var item = new NowPlayingSnapshot();
                    item.Playing = isPlaying;
                    item.Title = title;
                    item.Artist = artist;
                    item.Album = album;
                    item.AppId = appId;
                    item.PositionMs = positionMs;
                    item.DurationMs = durationMs;
                    item.ArtworkDataUrl = artworkDataUrl;
                    item.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    item.Score = score;
                    candidates.Add(item);
                }

                if (candidates.Count == 0)
                {
                    _latestSnapshot = null;
                    return null;
                }

                candidates.Sort(delegate (NowPlayingSnapshot a, NowPlayingSnapshot b)
                {
                    return b.Score.CompareTo(a.Score);
                });

                NowPlayingSnapshot snap = candidates[0];
                snap.Sessions = candidates;

                _latestSnapshot = snap;
                return snap;
            }
            finally
            {
                RefreshGate.Release();
            }
        }

        private static async Task<string> GetArtworkDataUrlAsync(
            string title,
            string artist,
            string album,
            IRandomAccessStreamReference thumbnailRef)
        {
            string cacheKey = (title ?? "") + "|" + (artist ?? "") + "|" + (album ?? "");
            lock (CacheLock)
            {
                string cached;
                if (ArtworkCache.TryGetValue(cacheKey, out cached))
                {
                    return cached;
                }
            }

            if (thumbnailRef == null)
            {
                return null;
            }

            try
            {
                using (IRandomAccessStreamWithContentType stream = await thumbnailRef.OpenReadAsync().AsTask())
                {
                    if (stream == null) return null;
                    string contentType = stream.ContentType;
                    byte[] rawBytes;
                    using (Stream netStream = stream.AsStreamForRead())
                    using (var ms = new MemoryStream())
                    {
                        byte[] buf = new byte[16384];
                        int total = 0;
                        int read;
                        while ((read = await netStream.ReadAsync(buf, 0, buf.Length)) > 0)
                        {
                            total += read;
                            if (total > MaxRawArtworkBytes)
                            {
                                return null;
                            }
                            ms.Write(buf, 0, read);
                        }
                        rawBytes = ms.ToArray();
                    }

                    if (rawBytes.Length == 0) return null;

                    string mime = DetectMimeType(contentType, rawBytes);
                    byte[] finalBytes = rawBytes;

                    if (rawBytes.Length > CompactArtworkThresholdBytes)
                    {
                        byte[] resized = TryResizeToJpeg(rawBytes, 256);
                        if (resized != null && resized.Length > 0 && resized.Length < rawBytes.Length)
                        {
                            finalBytes = resized;
                            mime = "image/jpeg";
                        }
                    }

                    string dataUrl = "data:" + mime + ";base64," + Convert.ToBase64String(finalBytes);
                    lock (CacheLock)
                    {
                        if (!ArtworkCache.ContainsKey(cacheKey))
                        {
                            ArtworkCache[cacheKey] = dataUrl;
                            ArtworkOrder.AddLast(cacheKey);
                            while (ArtworkOrder.Count > MaxArtworkCacheEntries)
                            {
                                string oldest = ArtworkOrder.First.Value;
                                ArtworkOrder.RemoveFirst();
                                ArtworkCache.Remove(oldest);
                            }
                        }
                    }
                    return dataUrl;
                }
            }
            catch
            {
                return null;
            }
        }

        private static byte[] TryResizeToJpeg(byte[] bytes, int maxEdge)
        {
            try
            {
                using (var inMs = new MemoryStream(bytes))
                using (var img = Image.FromStream(inMs))
                {
                    int w = img.Width;
                    int h = img.Height;
                    if (w <= 0 || h <= 0) return null;
                    if (w > maxEdge || h > maxEdge)
                    {
                        double scale = Math.Min((double)maxEdge / w, (double)maxEdge / h);
                        w = Math.Max(1, (int)Math.Round(w * scale));
                        h = Math.Max(1, (int)Math.Round(h * scale));
                    }
                    using (var bmp = new Bitmap(w, h))
                    using (var g = Graphics.FromImage(bmp))
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.SmoothingMode = SmoothingMode.HighQuality;
                        g.DrawImage(img, 0, 0, w, h);
                        using (var outMs = new MemoryStream())
                        {
                            ImageCodecInfo jpegCodec = GetJpegEncoder();
                            if (jpegCodec != null)
                            {
                                using (var ep = new EncoderParameters(1))
                                {
                                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L);
                                    bmp.Save(outMs, jpegCodec, ep);
                                }
                            }
                            else
                            {
                                bmp.Save(outMs, ImageFormat.Jpeg);
                            }
                            return outMs.ToArray();
                        }
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        private static ImageCodecInfo GetJpegEncoder()
        {
            ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
            for (int i = 0; i < codecs.Length; i++)
            {
                if (codecs[i].FormatID == ImageFormat.Jpeg.Guid) return codecs[i];
            }
            return null;
        }

        private static string DetectMimeType(string contentType, byte[] bytes)
        {
            if (!string.IsNullOrWhiteSpace(contentType))
            {
                string ct = contentType.Split(';')[0].Trim().ToLowerInvariant();
                if (ct.StartsWith("image/") && ct != "image/unknown")
                {
                    return ct;
                }
            }
            if (bytes.Length >= 4 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47) return "image/png";
            if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF) return "image/jpeg";
            if (bytes.Length >= 4 && bytes[0] == 0x47 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x38) return "image/gif";
            if (bytes.Length >= 12 && bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
                bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50) return "image/webp";
            return "image/png";
        }

        private static void AddCorsHeaders(HttpListenerResponse res)
        {
            res.Headers["Access-Control-Allow-Origin"] = "*";
            res.Headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
            res.Headers["Access-Control-Allow-Headers"] = "*";
            res.Headers["Cache-Control"] = "no-store";
        }

        private static void WriteJson(HttpListenerResponse res, int statusCode, string json)
        {
            byte[] data = Encoding.UTF8.GetBytes(json);
            res.StatusCode = statusCode;
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = data.Length;
            using (Stream output = res.OutputStream)
            {
                output.Write(data, 0, data.Length);
            }
        }

        private static string SerializeSnapshot(NowPlayingSnapshot s)
        {
            if (s == null || string.IsNullOrEmpty(s.Title))
            {
                return "{\"playing\":false}";
            }

            var sb = new StringBuilder(512);
            AppendSnapshotObject(sb, s, true);
            return sb.ToString();
        }

        private static void AppendSnapshotObject(StringBuilder sb, NowPlayingSnapshot s, bool includeSessions)
        {
            sb.Append("{\"playing\":");
            sb.Append(s.Playing ? "true" : "false");
            sb.Append(",\"title\":");
            AppendJsonString(sb, s.Title);
            sb.Append(",\"artist\":");
            AppendJsonString(sb, s.Artist ?? "");
            sb.Append(",\"album\":");
            AppendJsonString(sb, s.Album ?? "");
            sb.Append(",\"appId\":");
            AppendJsonString(sb, s.AppId ?? "");
            sb.Append(",\"positionMs\":");
            sb.Append(s.PositionMs);
            sb.Append(",\"durationMs\":");
            sb.Append(s.DurationMs);
            if (!string.IsNullOrEmpty(s.ArtworkDataUrl))
            {
                sb.Append(",\"artworkDataUrl\":");
                AppendJsonString(sb, s.ArtworkDataUrl);
            }
            sb.Append(",\"updatedAt\":");
            sb.Append(s.UpdatedAt);
            if (includeSessions && s.Sessions != null && s.Sessions.Count > 0)
            {
                sb.Append(",\"sessions\":[");
                for (int i = 0; i < s.Sessions.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    AppendSnapshotObject(sb, s.Sessions[i], false);
                }
                sb.Append(']');
            }
            sb.Append('}');
        }

        private static void AppendJsonString(StringBuilder sb, string value)
        {
            if (value == null)
            {
                sb.Append("null");
                return;
            }
            sb.Append('"');
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.Append("\\u");
                            sb.Append(((int)c).ToString("x4"));
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            sb.Append('"');
        }

        private static string SafeTrim(string s)
        {
            return s == null ? "" : s.Trim();
        }

        private static string Truncate(string s, int maxLen)
        {
            if (string.IsNullOrEmpty(s) || s.Length <= maxLen) return s ?? "";
            if (maxLen <= 1) return s.Substring(0, maxLen);
            return s.Substring(0, maxLen - 1) + "…";
        }

        private static Icon CreateMusicNoteIcon(out IntPtr hIcon)
        {
            using (var bmp = new Bitmap(32, 32))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);
                using (var bgBrush = new SolidBrush(Color.FromArgb(29, 155, 240)))
                {
                    g.FillEllipse(bgBrush, 1, 1, 30, 30);
                }
                using (var noteBrush = new SolidBrush(Color.White))
                using (var notePen = new Pen(Color.White, 2.5f))
                {
                    // Two eighth-note heads + stems + angled beam
                    g.FillEllipse(noteBrush, 7, 19, 7, 5);
                    g.FillEllipse(noteBrush, 18, 17, 7, 5);
                    g.DrawLine(notePen, 13, 21, 13, 9);
                    g.DrawLine(notePen, 24, 19, 24, 7);
                    using (var beamPen = new Pen(Color.White, 3.5f))
                    {
                        g.DrawLine(beamPen, 12, 9, 25, 7);
                    }
                }
                hIcon = bmp.GetHicon();
                return Icon.FromHandle(hIcon);
            }
        }
    }
}
