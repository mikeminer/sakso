// SPDX-License-Identifier: AGPL-3.0-only
#define WINVER 0x0501
#define _WIN32_WINNT 0x0501
#define _WIN32_IE 0x0600
#define WIN32_LEAN_AND_MEAN
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif

#include <windows.h>
#include <commctrl.h>
#include <shlobj.h>
#include <shellapi.h>
#include <string.h>
#include <wchar.h>
#include <stdio.h>

#define IDC_URL 1001
#define IDC_PASTE 1002
#define IDC_FLAC 1003
#define IDC_MP3_320 1004
#define IDC_MP3_256 1005
#define IDC_DEST 1006
#define IDC_BROWSE 1007
#define IDC_DOWNLOAD 1008
#define IDC_CANCEL 1009
#define IDC_OPEN 1010
#define IDC_LOG 1011
#define IDC_WAV 1012
#define IDC_WAV24 1013

#define WM_APP_LOG (WM_APP + 1)
#define WM_APP_DONE (WM_APP + 2)

#define WIN_W 560
#define WIN_H 760
#define MAX_BATCH_LINKS 50
#define MAX_URL_TEXT 16384

static const COLORREF kBg = RGB(243, 239, 230);
static const COLORREF kSurface = RGB(250, 247, 241);
static const COLORREF kInk = RGB(23, 22, 20);
static const COLORREF kMuted = RGB(92, 86, 78);
static const COLORREF kBrass = RGB(154, 115, 64);

static HINSTANCE g_inst = NULL;
static HWND g_hwnd = NULL;
static HWND g_url = NULL;
static HWND g_dest = NULL;
static HWND g_log = NULL;
static HWND g_download = NULL;
static HWND g_cancel = NULL;
static HFONT g_font = NULL;
static HFONT g_titleFont = NULL;
static HFONT g_smallFont = NULL;
static HBRUSH g_bgBrush = NULL;
static HBRUSH g_surfaceBrush = NULL;
static wchar_t g_appDir[MAX_PATH];
static wchar_t g_binDir[MAX_PATH];
static volatile LONG g_busy = 0;
static HANDLE g_job = NULL;
static HANDLE g_process = NULL;
static HANDLE g_thread = NULL;
static CRITICAL_SECTION g_cs;
static volatile LONG g_abortBatch = 0;

struct DownloadJob {
    wchar_t urls[MAX_BATCH_LINKS][128];
    int count;
    int skipped;
    wchar_t dest[MAX_PATH];
    wchar_t format[16];
    wchar_t quality[16];
    wchar_t postArgs[80];
    int useQuality;
};

static void TrimInPlace(wchar_t *s) {
    if (!s) return;
    wchar_t *start = s;
    while (*start == L' ' || *start == L'\t' || *start == L'\r' || *start == L'\n') start++;
    if (start != s) memmove(s, start, (wcslen(start) + 1) * sizeof(wchar_t));
    size_t n = wcslen(s);
    while (n > 0 && (s[n - 1] == L' ' || s[n - 1] == L'\t' || s[n - 1] == L'\r' || s[n - 1] == L'\n')) {
        s[--n] = 0;
    }
}

static int IsVideoId(const wchar_t *id) {
    if (!id) return 0;
    for (int i = 0; i < 11; i++) {
        wchar_t c = id[i];
        int ok = (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z') ||
                 (c >= L'0' && c <= L'9') || c == L'_' || c == L'-';
        if (!ok) return 0;
    }
    return id[11] == 0 || id[11] == L'/' || id[11] == L'?' || id[11] == L'&' || id[11] == L'#';
}

static int HostEquals(const wchar_t *host, const wchar_t *want) {
    return _wcsicmp(host, want) == 0;
}

static int ParseYoutubeUrl(const wchar_t *input, wchar_t *canonical, size_t canonicalChars) {
    wchar_t raw[1024];
    wcsncpy(raw, input, 1023);
    raw[1023] = 0;
    TrimInPlace(raw);
    if (!raw[0] || wcslen(raw) > 500) return 0;

    wchar_t url[1100];
    if (wcsstr(raw, L"://")) {
        wcsncpy(url, raw, 1099);
        url[1099] = 0;
    } else {
        _snwprintf(url, 1099, L"https://%s", raw);
        url[1099] = 0;
    }

    const wchar_t *p = url;
    if (_wcsnicmp(p, L"https://", 8) == 0) p += 8;
    else if (_wcsnicmp(p, L"http://", 7) == 0) p += 7;
    else return 0;

    if (wcschr(p, L'@')) return 0;

    wchar_t host[256];
    size_t hi = 0;
    while (*p && *p != L'/' && *p != L'?' && *p != L'#' && hi + 1 < 256) {
        host[hi++] = *p++;
    }
    host[hi] = 0;
    if (hi > 0 && host[hi - 1] == L'.') host[hi - 1] = 0;

    int allowed = HostEquals(host, L"youtube.com") || HostEquals(host, L"www.youtube.com") ||
                  HostEquals(host, L"m.youtube.com") || HostEquals(host, L"music.youtube.com") ||
                  HostEquals(host, L"youtu.be") || HostEquals(host, L"www.youtu.be");
    if (!allowed) return 0;

    wchar_t path[512];
    size_t pi = 0;
    if (*p == L'/') {
        while (*p && *p != L'?' && *p != L'#' && pi + 1 < 512) path[pi++] = *p++;
    }
    path[pi] = 0;

    wchar_t query[512];
    query[0] = 0;
    if (*p == L'?') {
        p++;
        size_t qi = 0;
        while (*p && *p != L'#' && qi + 1 < 512) query[qi++] = *p++;
        query[qi] = 0;
    }

    wchar_t videoId[16];
    videoId[0] = 0;

    if (HostEquals(host, L"youtu.be") || HostEquals(host, L"www.youtu.be")) {
        const wchar_t *id = path;
        if (*id == L'/') id++;
        if (IsVideoId(id)) {
            wcsncpy(videoId, id, 11);
            videoId[11] = 0;
        }
    } else {
        const wchar_t *seg = path;
        if (*seg == L'/') seg++;
        wchar_t first[64];
        size_t fi = 0;
        while (*seg && *seg != L'/' && fi + 1 < 64) first[fi++] = *seg++;
        first[fi] = 0;
        if (*seg == L'/') seg++;
        if (_wcsicmp(first, L"shorts") == 0 || _wcsicmp(first, L"embed") == 0 ||
            _wcsicmp(first, L"live") == 0 || _wcsicmp(first, L"v") == 0) {
            if (IsVideoId(seg)) {
                wcsncpy(videoId, seg, 11);
                videoId[11] = 0;
            }
        }
        if (!videoId[0]) {
            const wchar_t *v = query;
            while (*v) {
                if ((v == query || v[-1] == L'&') && _wcsnicmp(v, L"v=", 2) == 0) {
                    const wchar_t *id = v + 2;
                    if (IsVideoId(id)) {
                        wcsncpy(videoId, id, 11);
                        videoId[11] = 0;
                    }
                    break;
                }
                v++;
            }
        }
    }

    if (!videoId[0]) return 0;
    _snwprintf(canonical, (int)canonicalChars - 1, L"https://www.youtube.com/watch?v=%s", videoId);
    canonical[canonicalChars - 1] = 0;
    return 1;
}

static void AppendLogUtf16(const wchar_t *text) {
    if (!g_log || !text) return;
    int len = GetWindowTextLengthW(g_log);
    SendMessageW(g_log, EM_SETSEL, (WPARAM)len, (LPARAM)len);
    SendMessageW(g_log, EM_REPLACESEL, FALSE, (LPARAM)text);
    SendMessageW(g_log, EM_SCROLLCARET, 0, 0);
}

static void SetBusyUi(int busy) {
    EnableWindow(g_download, busy ? FALSE : TRUE);
    EnableWindow(g_cancel, busy ? TRUE : FALSE);
    EnableWindow(g_url, busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_PASTE), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_BROWSE), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_FLAC), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_MP3_320), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_MP3_256), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_WAV), busy ? FALSE : TRUE);
    EnableWindow(GetDlgItem(g_hwnd, IDC_WAV24), busy ? FALSE : TRUE);
}

static int FileExists(const wchar_t *path) {
    DWORD attr = GetFileAttributesW(path);
    return attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY);
}

static void GetAppDirectory(void) {
    DWORD n = GetModuleFileNameW(NULL, g_appDir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
        g_appDir[0] = 0;
        return;
    }
    wchar_t *slash = wcsrchr(g_appDir, L'\\');
    if (slash) *slash = 0;
    _snwprintf(g_binDir, MAX_PATH - 1, L"%s\\bin", g_appDir);
    g_binDir[MAX_PATH - 1] = 0;
}

static void DefaultDestination(wchar_t *out, size_t chars) {
    out[0] = 0;
    if (SUCCEEDED(SHGetFolderPathW(NULL, CSIDL_DESKTOPDIRECTORY, NULL, SHGFP_TYPE_CURRENT, out)) && out[0]) {
        return;
    }
    wcsncpy(out, g_appDir, chars - 1);
    out[chars - 1] = 0;
}

static int CALLBACK BrowseCallback(HWND hwnd, UINT msg, LPARAM lp, LPARAM data) {
    (void)lp;
    if (msg == BFFM_INITIALIZED && data) {
        SendMessageW(hwnd, BFFM_SETSELECTIONW, TRUE, data);
    }
    return 0;
}

static void BrowseDestination(void) {
    wchar_t current[MAX_PATH];
    GetWindowTextW(g_dest, current, MAX_PATH);

    BROWSEINFOW bi;
    ZeroMemory(&bi, sizeof(bi));
    bi.hwndOwner = g_hwnd;
    bi.pszDisplayName = NULL;
    bi.lpszTitle = L"Scegli la cartella di destinazione";
    bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE;
    bi.lpfn = BrowseCallback;
    bi.lParam = (LPARAM)current;

    LPITEMIDLIST pidl = SHBrowseForFolderW(&bi);
    if (!pidl) return;
    wchar_t path[MAX_PATH];
    if (SHGetPathFromIDListW(pidl, path)) {
        SetWindowTextW(g_dest, path);
    }
    CoTaskMemFree(pidl);
}

static void PasteClipboard(void) {
    if (!OpenClipboard(g_hwnd)) {
        AppendLogUtf16(L"Impossibile aprire gli appunti.\r\n");
        return;
    }
    HANDLE h = GetClipboardData(CF_UNICODETEXT);
    if (!h) {
        CloseClipboard();
        AppendLogUtf16(L"Gli appunti sono vuoti.\r\n");
        return;
    }
    const wchar_t *text = (const wchar_t *)GlobalLock(h);
    if (text) {
        size_t n = wcslen(text);
        if (n >= MAX_URL_TEXT) n = MAX_URL_TEXT - 1;
        wchar_t *buf = (wchar_t *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, (n + 1) * sizeof(wchar_t));
        if (buf) {
            wcsncpy(buf, text, n);
            buf[n] = 0;
            TrimInPlace(buf);
            SetWindowTextW(g_url, buf);
            HeapFree(GetProcessHeap(), 0, buf);
        }
        GlobalUnlock(h);
    }
    CloseClipboard();
}

static void QuoteArg(const wchar_t *in, wchar_t *out, size_t chars) {
    size_t o = 0;
    if (o + 1 < chars) out[o++] = L'"';
    for (size_t i = 0; in[i] && o + 3 < chars; i++) {
        if (in[i] == L'"') {
            out[o++] = L'\\';
            out[o++] = L'"';
        } else {
            out[o++] = in[i];
        }
    }
    if (o + 1 < chars) out[o++] = L'"';
    out[o] = 0;
}

static DWORD RunOneDownload(DownloadJob *job, const wchar_t *url) {
    wchar_t ytdlp[MAX_PATH];
    _snwprintf(ytdlp, MAX_PATH - 1, L"%s\\yt-dlp.exe", g_binDir);
    ytdlp[MAX_PATH - 1] = 0;

    wchar_t outtmpl[MAX_PATH + 32];
    _snwprintf(outtmpl, MAX_PATH + 31, L"%s\\%%(title)s.%%(ext)s", job->dest);

    wchar_t qjs[MAX_PATH];
    _snwprintf(qjs, MAX_PATH - 1, L"%s\\qjs.exe", g_binDir);
    qjs[MAX_PATH - 1] = 0;

    wchar_t jsRuntime[MAX_PATH + 16];
    _snwprintf(jsRuntime, MAX_PATH + 15, L"quickjs:%s", qjs);
    jsRuntime[MAX_PATH + 15] = 0;

    wchar_t qUrl[1200], qOut[MAX_PATH + 64], qJsRuntime[MAX_PATH + 32], qBin[MAX_PATH + 8];
    QuoteArg(url, qUrl, 1200);
    QuoteArg(outtmpl, qOut, MAX_PATH + 64);
    QuoteArg(jsRuntime, qJsRuntime, MAX_PATH + 32);
    QuoteArg(g_binDir, qBin, MAX_PATH + 8);

    wchar_t qPost[160];
    qPost[0] = 0;
    if (job->postArgs[0]) QuoteArg(job->postArgs, qPost, 160);

    wchar_t cmd[4096];
    if (job->postArgs[0]) {
        _snwprintf(
            cmd,
            4095,
            L"\"%s\" --no-playlist --newline --no-color --js-runtimes %s --ffmpeg-location %s -x --audio-format %s --postprocessor-args %s -o %s %s",
            ytdlp,
            qJsRuntime,
            qBin,
            job->format,
            qPost,
            qOut,
            qUrl
        );
    } else if (job->useQuality) {
        _snwprintf(
            cmd,
            4095,
            L"\"%s\" --no-playlist --newline --no-color --js-runtimes %s --ffmpeg-location %s -x --audio-format %s --audio-quality %s -o %s %s",
            ytdlp,
            qJsRuntime,
            qBin,
            job->format,
            job->quality,
            qOut,
            qUrl
        );
    } else {
        _snwprintf(
            cmd,
            4095,
            L"\"%s\" --no-playlist --newline --no-color --js-runtimes %s --ffmpeg-location %s -x --audio-format %s -o %s %s",
            ytdlp,
            qJsRuntime,
            qBin,
            job->format,
            qOut,
            qUrl
        );
    }
    cmd[4095] = 0;

    SECURITY_ATTRIBUTES sa;
    sa.nLength = sizeof(sa);
    sa.lpSecurityDescriptor = NULL;
    sa.bInheritHandle = TRUE;

    HANDLE rd = NULL, wr = NULL;
    if (!CreatePipe(&rd, &wr, &sa, 0)) {
        PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Impossibile creare il canale di output.\r\n"));
        return 1;
    }
    SetHandleInformation(rd, HANDLE_FLAG_INHERIT, 0);

    HANDLE wrErr = NULL;
    DuplicateHandle(GetCurrentProcess(), wr, GetCurrentProcess(), &wrErr, 0, TRUE, DUPLICATE_SAME_ACCESS);

    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof(si));
    ZeroMemory(&pi, sizeof(pi));
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput = wr;
    si.hStdError = wrErr ? wrErr : wr;

    wchar_t pathEnv[32768];
    DWORD pathLen = GetEnvironmentVariableW(L"PATH", pathEnv, 32768);
    wchar_t newPath[32768];
    if (pathLen > 0 && pathLen < 32768) {
        _snwprintf(newPath, 32767, L"%s;%s\\_internal;%s", g_binDir, g_binDir, pathEnv);
    } else {
        _snwprintf(newPath, 32767, L"%s;%s\\_internal", g_binDir, g_binDir);
    }
    newPath[32767] = 0;
    SetEnvironmentVariableW(L"PATH", newPath);

    BOOL created = CreateProcessW(
        ytdlp,
        cmd,
        NULL,
        NULL,
        TRUE,
        CREATE_NO_WINDOW | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
        NULL,
        g_appDir,
        &si,
        &pi
    );

    CloseHandle(wr);
    if (wrErr) CloseHandle(wrErr);

    if (!created) {
        CloseHandle(rd);
        PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Impossibile avviare yt-dlp.exe. Controlla la cartella bin.\r\n"));
        return 1;
    }

    EnterCriticalSection(&g_cs);
    if (g_job) {
        AssignProcessToJobObject(g_job, pi.hProcess);
    }
    g_process = pi.hProcess;
    LeaveCriticalSection(&g_cs);

    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);

    char raw[1024];
    char leftover[8];
    int leftoverLen = 0;
    DWORD read = 0;
    while (ReadFile(rd, raw, sizeof(raw), &read, NULL) && read > 0) {
        char buf[1032];
        int total = leftoverLen;
        if (leftoverLen) memcpy(buf, leftover, leftoverLen);
        memcpy(buf + leftoverLen, raw, read);
        total += (int)read;
        leftoverLen = 0;

        int usable = total;
        while (usable > 0) {
            unsigned char c = (unsigned char)buf[usable - 1];
            if ((c & 0x80) == 0) break;
            int need = 1;
            if ((c & 0xE0) == 0xC0) need = 2;
            else if ((c & 0xF0) == 0xE0) need = 3;
            else if ((c & 0xF8) == 0xF0) need = 4;
            int start = usable - 1;
            while (start > 0 && ((unsigned char)buf[start] & 0xC0) == 0x80) start--;
            int have = usable - start;
            if (have < need && ((unsigned char)buf[start] & 0x80)) {
                leftoverLen = have;
                memcpy(leftover, buf + start, have);
                usable = start;
            }
            break;
        }

        if (usable > 0) {
            int wlen = MultiByteToWideChar(CP_UTF8, 0, buf, usable, NULL, 0);
            if (wlen <= 0) {
                wlen = MultiByteToWideChar(CP_ACP, 0, buf, usable, NULL, 0);
                if (wlen > 0) {
                    wchar_t *wide = (wchar_t *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, (wlen + 3) * sizeof(wchar_t));
                    if (wide) {
                        MultiByteToWideChar(CP_ACP, 0, buf, usable, wide, wlen);
                        for (int i = 0; i < wlen; i++) {
                            if (wide[i] == L'\n' && (i == 0 || wide[i - 1] != L'\r')) {
                                /* converted below */
                            }
                        }
                        PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)wide);
                    }
                }
            } else {
                wchar_t *wide = (wchar_t *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, (wlen + 4) * sizeof(wchar_t));
                if (wide) {
                    MultiByteToWideChar(CP_UTF8, 0, buf, usable, wide, wlen);
                    wide[wlen] = 0;
                    /* Normalize lone LF to CRLF for the edit control. */
                    int extra = 0;
                    for (int i = 0; i < wlen; i++) {
                        if (wide[i] == L'\n' && (i == 0 || wide[i - 1] != L'\r')) extra++;
                    }
                    if (extra) {
                        wchar_t *fixed = (wchar_t *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, (wlen + extra + 1) * sizeof(wchar_t));
                        if (fixed) {
                            int j = 0;
                            for (int i = 0; i < wlen; i++) {
                                if (wide[i] == L'\n' && (i == 0 || wide[i - 1] != L'\r')) fixed[j++] = L'\r';
                                fixed[j++] = wide[i];
                            }
                            HeapFree(GetProcessHeap(), 0, wide);
                            wide = fixed;
                        }
                    }
                    PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)wide);
                }
            }
        }
    }
    CloseHandle(rd);

    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);

    EnterCriticalSection(&g_cs);
    if (g_process == pi.hProcess) g_process = NULL;
    LeaveCriticalSection(&g_cs);
    CloseHandle(pi.hProcess);
    return code;
}

static DWORD WINAPI DownloadThread(LPVOID param) {
    DownloadJob *job = (DownloadJob *)param;
    int completed = 0;
    int errors = 0;

    for (int i = 0; i < job->count; i++) {
        if (InterlockedCompareExchange(&g_abortBatch, 0, 0) != 0) {
            PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Coda interrotta.\r\n"));
            break;
        }
        wchar_t header[256];
        _snwprintf(header, 255, L"\r\nLink %d di %d: %s\r\n", i + 1, job->count, job->urls[i]);
        header[255] = 0;
        PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(header));

        DWORD code = RunOneDownload(job, job->urls[i]);
        if (InterlockedCompareExchange(&g_abortBatch, 0, 0) != 0) {
            errors += 1;
            PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Download interrotto.\r\n"));
            break;
        }
        if (code == 0) {
            completed += 1;
            PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Completato.\r\n"));
        } else {
            errors += 1;
            PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(L"Errore su questo link.\r\n"));
        }
    }

    wchar_t summary[128];
    _snwprintf(summary, 127, L"\r\n%d completati, %d errori\r\n", completed, errors);
    summary[127] = 0;
    PostMessageW(g_hwnd, WM_APP_LOG, 0, (LPARAM)_wcsdup(summary));
    PostMessageW(g_hwnd, WM_APP_DONE, (WPARAM)(errors ? 1 : 0), 0);
    HeapFree(GetProcessHeap(), 0, job);
    return errors ? 1 : 0;
}

static int UrlAlreadyQueued(DownloadJob *job, const wchar_t *canonical) {
    for (int i = 0; i < job->count; i++) {
        if (wcscmp(job->urls[i], canonical) == 0) return 1;
    }
    return 0;
}

static int CollectBatch(DownloadJob *job, const wchar_t *text) {
    int uniqueValid = 0;
    const wchar_t *p = text;
    int lineNo = 1;
    while (*p) {
        wchar_t line[1024];
        size_t n = 0;
        while (*p && *p != L'\n' && *p != L'\r' && n + 1 < 1024) line[n++] = *p++;
        line[n] = 0;
        if (*p == L'\r') p++;
        if (*p == L'\n') p++;
        TrimInPlace(line);
        if (line[0]) {
            wchar_t canonical[128];
            if (!ParseYoutubeUrl(line, canonical, 128)) {
                wchar_t msg[1200];
                _snwprintf(msg, 1199, L"Riga %d non valida, la salto: %s\r\n", lineNo, line);
                msg[1199] = 0;
                AppendLogUtf16(msg);
                job->skipped += 1;
            } else if (UrlAlreadyQueued(job, canonical)) {
                AppendLogUtf16(L"Link duplicato ignorato.\r\n");
            } else {
                uniqueValid += 1;
                if (job->count < MAX_BATCH_LINKS) {
                    wcsncpy(job->urls[job->count], canonical, 127);
                    job->urls[job->count][127] = 0;
                    job->count += 1;
                }
            }
        }
        lineNo += 1;
    }
    return uniqueValid;
}

static void StartDownload(void) {
    if (InterlockedCompareExchange(&g_busy, 1, 0) != 0) return;

    int textLen = GetWindowTextLengthW(g_url);
    if (textLen < 0) textLen = 0;
    if (textLen >= MAX_URL_TEXT) textLen = MAX_URL_TEXT - 1;
    wchar_t *text = (wchar_t *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, (textLen + 1) * sizeof(wchar_t));
    if (!text) {
        InterlockedExchange(&g_busy, 0);
        return;
    }
    GetWindowTextW(g_url, text, textLen + 1);

    wchar_t dest[MAX_PATH];
    GetWindowTextW(g_dest, dest, MAX_PATH);
    TrimInPlace(dest);
    if (!dest[0]) DefaultDestination(dest, MAX_PATH);
    DWORD attr = GetFileAttributesW(dest);
    if (attr == INVALID_FILE_ATTRIBUTES || !(attr & FILE_ATTRIBUTE_DIRECTORY)) {
        HeapFree(GetProcessHeap(), 0, text);
        InterlockedExchange(&g_busy, 0);
        AppendLogUtf16(L"La cartella di destinazione non esiste.\r\n");
        return;
    }

    wchar_t ytdlp[MAX_PATH], qjs[MAX_PATH], ffmpeg[MAX_PATH];
    _snwprintf(ytdlp, MAX_PATH - 1, L"%s\\yt-dlp.exe", g_binDir);
    _snwprintf(qjs, MAX_PATH - 1, L"%s\\qjs.exe", g_binDir);
    _snwprintf(ffmpeg, MAX_PATH - 1, L"%s\\ffmpeg.exe", g_binDir);
    if (!FileExists(ytdlp) || !FileExists(qjs) || !FileExists(ffmpeg)) {
        HeapFree(GetProcessHeap(), 0, text);
        InterlockedExchange(&g_busy, 0);
        AppendLogUtf16(L"Mancano i programmi in bin\\. Estrai di nuovo lo zip completo.\r\n");
        return;
    }

    DownloadJob *job = (DownloadJob *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(DownloadJob));
    if (!job) {
        HeapFree(GetProcessHeap(), 0, text);
        InterlockedExchange(&g_busy, 0);
        return;
    }
    wcsncpy(job->dest, dest, MAX_PATH - 1);
    int uniqueValid = CollectBatch(job, text);
    HeapFree(GetProcessHeap(), 0, text);
    if (uniqueValid > MAX_BATCH_LINKS) {
        HeapFree(GetProcessHeap(), 0, job);
        InterlockedExchange(&g_busy, 0);
        AppendLogUtf16(L"Puoi scaricare al massimo 50 link per volta.\r\n");
        return;
    }
    if (job->count <= 0) {
        HeapFree(GetProcessHeap(), 0, job);
        InterlockedExchange(&g_busy, 0);
        AppendLogUtf16(L"Incolla un link YouTube valido: watch, youtu.be, Shorts o YouTube Music.\r\n");
        return;
    }
    job->postArgs[0] = 0;
    if (SendMessageW(GetDlgItem(g_hwnd, IDC_WAV), BM_GETCHECK, 0, 0) == BST_CHECKED) {
        wcscpy(job->format, L"wav");
        wcscpy(job->quality, L"0");
        wcscpy(job->postArgs, L"ExtractAudio:-acodec pcm_s16le -ar 44100");
        job->useQuality = 0;
    } else if (SendMessageW(GetDlgItem(g_hwnd, IDC_WAV24), BM_GETCHECK, 0, 0) == BST_CHECKED) {
        wcscpy(job->format, L"wav");
        wcscpy(job->quality, L"0");
        wcscpy(job->postArgs, L"ExtractAudio:-acodec pcm_s24le -ar 48000");
        job->useQuality = 0;
    } else if (SendMessageW(GetDlgItem(g_hwnd, IDC_MP3_320), BM_GETCHECK, 0, 0) == BST_CHECKED) {
        wcscpy(job->format, L"mp3");
        wcscpy(job->quality, L"320K");
        job->useQuality = 1;
    } else if (SendMessageW(GetDlgItem(g_hwnd, IDC_MP3_256), BM_GETCHECK, 0, 0) == BST_CHECKED) {
        wcscpy(job->format, L"mp3");
        wcscpy(job->quality, L"256K");
        job->useQuality = 1;
    } else {
        wcscpy(job->format, L"flac");
        wcscpy(job->quality, L"0");
        job->useQuality = 1;
    }

    InterlockedExchange(&g_abortBatch, 0);
    SetBusyUi(1);
    AppendLogUtf16(L"\r\nAvvio download...\r\n");

    EnterCriticalSection(&g_cs);
    if (g_job) CloseHandle(g_job);
    g_job = CreateJobObjectW(NULL, NULL);
    if (g_job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info;
        ZeroMemory(&info, sizeof(info));
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(g_job, JobObjectExtendedLimitInformation, &info, sizeof(info));
    }
    LeaveCriticalSection(&g_cs);

    g_thread = CreateThread(NULL, 0, DownloadThread, job, 0, NULL);
    if (!g_thread) {
        HeapFree(GetProcessHeap(), 0, job);
        InterlockedExchange(&g_busy, 0);
        SetBusyUi(0);
        AppendLogUtf16(L"Impossibile avviare il download.\r\n");
    }
}

static void CancelDownload(void) {
    InterlockedExchange(&g_abortBatch, 1);
    EnterCriticalSection(&g_cs);
    if (g_job) {
        TerminateJobObject(g_job, 1);
    } else if (g_process) {
        TerminateProcess(g_process, 1);
    }
    LeaveCriticalSection(&g_cs);
    AppendLogUtf16(L"Annullamento richiesto...\r\n");
}

static void OpenDestination(void) {
    wchar_t dest[MAX_PATH];
    GetWindowTextW(g_dest, dest, MAX_PATH);
    TrimInPlace(dest);
    if (!dest[0]) DefaultDestination(dest, MAX_PATH);
    ShellExecuteW(g_hwnd, L"open", dest, NULL, NULL, SW_SHOWNORMAL);
}

static HWND MakeControl(DWORD ex, const wchar_t *cls, const wchar_t *text, DWORD style, int x, int y, int w, int h, int id) {
    HWND hwnd = CreateWindowExW(
        ex, cls, text, WS_CHILD | WS_VISIBLE | style,
        x, y, w, h, g_hwnd, (HMENU)(INT_PTR)id, g_inst, NULL
    );
    if (hwnd && g_font) SendMessageW(hwnd, WM_SETFONT, (WPARAM)g_font, TRUE);
    return hwnd;
}

static void LayoutCreate(HWND hwnd) {
    g_hwnd = hwnd;
    HWND title = MakeControl(0, L"STATIC", L"Sakso", SS_LEFT, 20, 16, 200, 28, 0);
    if (title) SendMessageW(title, WM_SETFONT, (WPARAM)g_titleFont, TRUE);

    MakeControl(0, L"STATIC", L"Edizione Windows XP", SS_LEFT, 22, 46, 300, 18, 0);
    MakeControl(0, L"STATIC", L"Link YouTube, uno per riga", SS_LEFT, 20, 78, 280, 18, 0);
    g_url = MakeControl(
        WS_EX_CLIENTEDGE, L"EDIT", L"",
        ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN | WS_VSCROLL,
        20, 98, 400, 92, IDC_URL
    );
    MakeControl(0, L"BUTTON", L"Incolla", BS_PUSHBUTTON, 430, 97, 110, 28, IDC_PASTE);

    MakeControl(0, L"BUTTON", L"FLAC (lossless)", BS_AUTORADIOBUTTON | WS_GROUP, 20, 204, 140, 22, IDC_FLAC);
    MakeControl(0, L"BUTTON", L"WAV 16 bit 44,1 kHz", BS_AUTORADIOBUTTON, 170, 204, 180, 22, IDC_WAV);
    MakeControl(0, L"BUTTON", L"WAV 24 bit 48 kHz", BS_AUTORADIOBUTTON, 360, 204, 170, 22, IDC_WAV24);
    MakeControl(0, L"BUTTON", L"MP3 320 kbps", BS_AUTORADIOBUTTON, 20, 228, 140, 22, IDC_MP3_320);
    MakeControl(0, L"BUTTON", L"MP3 256 kbps", BS_AUTORADIOBUTTON, 170, 228, 140, 22, IDC_MP3_256);
    SendMessageW(GetDlgItem(hwnd, IDC_FLAC), BM_SETCHECK, BST_CHECKED, 0);

    MakeControl(
        0, L"STATIC",
        L"YouTube: Opus 48 kHz compresso. Il WAV 24/48 evita il ricampionamento, senza aggiungere qualità.",
        SS_LEFT, 20, 252, 520, 32, 0
    );

    MakeControl(0, L"STATIC", L"Cartella di destinazione", SS_LEFT, 20, 288, 240, 18, 0);
    g_dest = MakeControl(WS_EX_CLIENTEDGE, L"EDIT", L"", ES_AUTOHSCROLL, 20, 308, 400, 26, IDC_DEST);
    MakeControl(0, L"BUTTON", L"Sfoglia...", BS_PUSHBUTTON, 430, 307, 110, 28, IDC_BROWSE);

    g_download = MakeControl(0, L"BUTTON", L"Scarica", BS_DEFPUSHBUTTON, 20, 348, 160, 34, IDC_DOWNLOAD);
    g_cancel = MakeControl(0, L"BUTTON", L"Annulla", BS_PUSHBUTTON, 190, 348, 120, 34, IDC_CANCEL);
    MakeControl(0, L"BUTTON", L"Apri cartella", BS_PUSHBUTTON, 320, 348, 140, 34, IDC_OPEN);
    EnableWindow(g_cancel, FALSE);

    MakeControl(0, L"STATIC", L"Stato", SS_LEFT, 20, 394, 120, 18, 0);
    g_log = MakeControl(
        WS_EX_CLIENTEDGE, L"EDIT", L"",
        ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL | ES_WANTRETURN | WS_VSCROLL,
        20, 414, 520, 230, IDC_LOG
    );

    HWND footer = MakeControl(
        0, L"STATIC",
        L"© 2026 ANIMA Industrie Cibernetiche SRLS · anima@industriecibernetiche.it · Licenza AGPL-3.0",
        SS_LEFT, 20, 656, 520, 32, 0
    );
    if (footer) SendMessageW(footer, WM_SETFONT, (WPARAM)g_smallFont, TRUE);

    wchar_t desktop[MAX_PATH];
    DefaultDestination(desktop, MAX_PATH);
    SetWindowTextW(g_dest, desktop);
    SendMessageW(g_url, EM_SETLIMITTEXT, MAX_URL_TEXT - 1, 0);
    SetFocus(g_url);

    AppendLogUtf16(L"Pronto. Incolla uno o più link YouTube, uno per riga, e premi Scarica.\r\n");
    AppendLogUtf16(L"Funziona con youtube.com, youtu.be, Shorts e music.youtube.com. Massimo 50 link.\r\n");
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
    case WM_CREATE:
        LayoutCreate(hwnd);
        return 0;
    case WM_CTLCOLORSTATIC:
    case WM_CTLCOLORBTN: {
        HDC hdc = (HDC)wParam;
        SetBkColor(hdc, kBg);
        SetTextColor(hdc, kInk);
        return (LRESULT)g_bgBrush;
    }
    case WM_CTLCOLOREDIT: {
        HDC hdc = (HDC)wParam;
        SetBkColor(hdc, kSurface);
        SetTextColor(hdc, kInk);
        return (LRESULT)g_surfaceBrush;
    }
    case WM_ERASEBKGND: {
        RECT rc;
        GetClientRect(hwnd, &rc);
        FillRect((HDC)wParam, &rc, g_bgBrush);
        return 1;
    }
    case WM_COMMAND:
        switch (LOWORD(wParam)) {
        case IDC_PASTE:
            PasteClipboard();
            return 0;
        case IDC_BROWSE:
            BrowseDestination();
            return 0;
        case IDC_DOWNLOAD:
            StartDownload();
            return 0;
        case IDC_CANCEL:
            CancelDownload();
            return 0;
        case IDC_OPEN:
            OpenDestination();
            return 0;
        }
        break;
    case WM_APP_LOG: {
        wchar_t *text = (wchar_t *)lParam;
        if (text) {
            AppendLogUtf16(text);
            HeapFree(GetProcessHeap(), 0, text);
        }
        return 0;
    }
    case WM_APP_DONE: {
        DWORD code = (DWORD)wParam;
        if (g_thread) {
            CloseHandle(g_thread);
            g_thread = NULL;
        }
        EnterCriticalSection(&g_cs);
        if (g_job) {
            CloseHandle(g_job);
            g_job = NULL;
        }
        LeaveCriticalSection(&g_cs);
        InterlockedExchange(&g_busy, 0);
        SetBusyUi(0);
        if (code == 0) AppendLogUtf16(L"Coda completata.\r\n");
        else AppendLogUtf16(L"Coda terminata con errori o interruzioni.\r\n");
        return 0;
    }
    case WM_CLOSE:
        if (g_busy) CancelDownload();
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, LPWSTR cmd, int show) {
    (void)prev;
    (void)cmd;
    g_inst = inst;
    InitializeCriticalSection(&g_cs);
    GetAppDirectory();
    if (g_appDir[0]) SetCurrentDirectoryW(g_appDir);

    INITCOMMONCONTROLSEX icc;
    icc.dwSize = sizeof(icc);
    icc.dwICC = ICC_STANDARD_CLASSES | ICC_WIN95_CLASSES;
    InitCommonControlsEx(&icc);
    CoInitialize(NULL);

    g_bgBrush = CreateSolidBrush(kBg);
    g_surfaceBrush = CreateSolidBrush(kSurface);
    g_font = CreateFontW(-13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                         OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                         DEFAULT_PITCH | FF_DONTCARE, L"Tahoma");
    g_titleFont = CreateFontW(-24, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                              OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                              DEFAULT_PITCH | FF_DONTCARE, L"Tahoma");
    g_smallFont = CreateFontW(-11, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                              OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, DEFAULT_QUALITY,
                              DEFAULT_PITCH | FF_DONTCARE, L"Tahoma");

    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = inst;
    wc.hIcon = LoadIconW(inst, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hCursor = LoadCursor(NULL, IDC_ARROW);
    wc.hbrBackground = g_bgBrush;
    wc.lpszClassName = L"SaksoXPWindow";
    RegisterClassExW(&wc);

    RECT rc = {0, 0, WIN_W, WIN_H};
    AdjustWindowRect(&rc, WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX, FALSE);
    HWND hwnd = CreateWindowExW(
        0, L"SaksoXPWindow", L"Sakso — Edizione Windows XP",
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
        CW_USEDEFAULT, CW_USEDEFAULT, rc.right - rc.left, rc.bottom - rc.top,
        NULL, NULL, inst, NULL
    );
    if (!hwnd) return 1;
    ShowWindow(hwnd, show);
    UpdateWindow(hwnd);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        if (!IsDialogMessageW(hwnd, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    if (g_font) DeleteObject(g_font);
    if (g_titleFont) DeleteObject(g_titleFont);
    if (g_smallFont) DeleteObject(g_smallFont);
    if (g_bgBrush) DeleteObject(g_bgBrush);
    if (g_surfaceBrush) DeleteObject(g_surfaceBrush);
    CoUninitialize();
    DeleteCriticalSection(&g_cs);
    return (int)msg.wParam;
}
