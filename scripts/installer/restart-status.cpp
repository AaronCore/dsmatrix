#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <d2d1.h>
#include <dwrite.h>
#include <algorithm>
#include <cmath>
#include <cwchar>
#include <new>
#include <string>

namespace {

template <typename T>
class ComPtr {
public:
    ComPtr() = default;
    ~ComPtr() { Reset(); }
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;

    T* Get() const { return ptr_; }
    T** Put() {
        Reset();
        return &ptr_;
    }
    T* operator->() const { return ptr_; }

    void Reset() {
        if (ptr_) {
            ptr_->Release();
            ptr_ = nullptr;
        }
    }

private:
    T* ptr_ = nullptr;
};

constexpr wchar_t kStateKey[] = L"DshDesktopPro.RestartBanner";
constexpr wchar_t kProductTitle[] = L"DSH Desktop Pro";
constexpr int kIconId = 0xffff;
constexpr int kTitleId = 76;
constexpr int kBodyId = 1030;
constexpr DWORD kDwmwaUseImmersiveDarkMode = 20;
constexpr DWORD kDwmwaWindowCornerPreference = 33;
constexpr DWORD kDwmwcpRound = 2;

struct BannerStyle {
    DLGPROC previous;
    HBRUSH brush;
    HFONT font;
    HFONT titleFont;
    COLORREF background;
    COLORREF foreground;
    HBITMAP bitmap;
};

struct DwmApi {
    using SetAttrFn = HRESULT(WINAPI*)(HWND, DWORD, LPCVOID, DWORD);
    using ExtendFrameFn = HRESULT(WINAPI*)(HWND, const MARGINS*);
    SetAttrFn setAttr = nullptr;
    ExtendFrameFn extendFrame = nullptr;

    static const DwmApi& Load() {
        static const DwmApi api = []() {
            DwmApi loaded{};
            HMODULE module = LoadLibraryExW(L"dwmapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
            if (module) {
#pragma warning(push)
#pragma warning(disable: 4191)
                loaded.setAttr = reinterpret_cast<SetAttrFn>(GetProcAddress(module, "DwmSetWindowAttribute"));
                loaded.extendFrame = reinterpret_cast<ExtendFrameFn>(GetProcAddress(module, "DwmExtendFrameIntoClientArea"));
#pragma warning(pop)
            }
            return loaded;
        }();
        return api;
    }
};

bool DetectSystemDarkTheme() {
    DWORD value = 1;
    DWORD size = sizeof(value);
    const LONG status = RegGetValueW(
        HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"AppsUseLightTheme",
        RRF_RT_REG_DWORD,
        nullptr,
        &value,
        &size);
    return status == ERROR_SUCCESS && value == 0;
}

HRESULT ApplyDwmFrame(HWND window) {
    const DwmApi& dwm = DwmApi::Load();
    if (!dwm.setAttr || !dwm.extendFrame) return E_NOTIMPL;
    SetWindowLongW(window, GWL_STYLE, GetWindowLongW(window, GWL_STYLE) | WS_THICKFRAME | WS_CAPTION);
    const DWMNCRENDERINGPOLICY policy = DWMNCRP_ENABLED;
    HRESULT result = dwm.setAttr(window, DWMWA_NCRENDERING_POLICY, &policy, sizeof(policy));
    if (FAILED(result)) return result;
    const DWORD rounded = kDwmwcpRound;
    dwm.setAttr(window, kDwmwaWindowCornerPreference, &rounded, sizeof(rounded));
    const MARGINS margins = {1, 1, 1, 1};
    result = dwm.extendFrame(window, &margins);
    SetWindowPos(window, nullptr, 0, 0, 0, 0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return result;
}

HBITMAP RenderParagraphBitmap(HWND window, LPCWSTR text, LPCWSTR face, LPCWSTR locale,
        int logicalSize, int width, UINT dpi, COLORREF background, COLORREF foreground, LONG& height) {
    HMODULE write = LoadLibraryExW(L"dwrite.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    HMODULE draw = LoadLibraryExW(L"d2d1.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!write || !draw) return nullptr;
#pragma warning(push)
#pragma warning(disable: 4191)
    auto createWrite = reinterpret_cast<decltype(&DWriteCreateFactory)>(GetProcAddress(write, "DWriteCreateFactory"));
    using CreateDrawFn = HRESULT(WINAPI*)(D2D1_FACTORY_TYPE, REFIID, const D2D1_FACTORY_OPTIONS*, void**);
    auto createDraw = reinterpret_cast<CreateDrawFn>(GetProcAddress(draw, "D2D1CreateFactory"));
#pragma warning(pop)
    if (!createWrite || !createDraw) return nullptr;

    ComPtr<IDWriteFactory> factory;
    ComPtr<IDWriteTextFormat> format;
    ComPtr<IDWriteTextLayout> layout;
    ComPtr<ID2D1Factory> graphics;
    ComPtr<ID2D1DCRenderTarget> target;
    ComPtr<ID2D1SolidColorBrush> brush;
    const float scale = static_cast<float>(dpi) / 96.0f;
    if (FAILED(createWrite(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), reinterpret_cast<IUnknown**>(factory.Put()))) ||
        FAILED(factory->CreateTextFormat(face, nullptr, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL, static_cast<float>(logicalSize), locale, format.Put())) ||
        FAILED(format->SetWordWrapping(DWRITE_WORD_WRAPPING_EMERGENCY_BREAK)) ||
        FAILED(factory->CreateTextLayout(text, static_cast<UINT32>(wcslen(text)), format.Get(), width / scale, 4096.0f, layout.Put())) ||
        FAILED(createDraw(D2D1_FACTORY_TYPE_SINGLE_THREADED, __uuidof(ID2D1Factory), nullptr, reinterpret_cast<void**>(graphics.Put())))) {
        return nullptr;
    }

    DWRITE_TEXT_METRICS metrics{};
    if (FAILED(layout->GetMetrics(&metrics))) return nullptr;
    const LONG bitmapHeight = static_cast<LONG>(std::ceil(metrics.height * scale));
    if (bitmapHeight <= 0) return nullptr;

    const auto props = D2D1::RenderTargetProperties(D2D1_RENDER_TARGET_TYPE_SOFTWARE,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_IGNORE),
        static_cast<float>(dpi), static_cast<float>(dpi));
    if (FAILED(graphics->CreateDCRenderTarget(&props, target.Put()))) return nullptr;

    HDC screen = GetDC(window);
    if (!screen) return nullptr;
    HDC dc = CreateCompatibleDC(screen);
    HBITMAP bitmap = CreateCompatibleBitmap(screen, width, bitmapHeight);
    ReleaseDC(window, screen);

    const auto toColor = [](COLORREF c) {
        return D2D1::ColorF(GetRValue(c) / 255.0f, GetGValue(c) / 255.0f, GetBValue(c) / 255.0f);
    };
    const RECT bounds{0, 0, width, bitmapHeight};
    HGDIOBJ old = dc && bitmap ? SelectObject(dc, bitmap) : nullptr;
    bool painted = false;
    if (old && SUCCEEDED(target->BindDC(dc, &bounds)) && SUCCEEDED(target->CreateSolidColorBrush(toColor(foreground), brush.Put()))) {
        target->BeginDraw();
        target->Clear(toColor(background));
        target->DrawTextLayout(D2D1::Point2F(), layout.Get(), brush.Get());
        painted = SUCCEEDED(target->EndDraw());
    }
    if (old) SelectObject(dc, old);
    if (dc) DeleteDC(dc);
    if (!painted) {
        if (bitmap) DeleteObject(bitmap);
        return nullptr;
    }
    height = bitmapHeight;
    return bitmap;
}

INT_PTR CALLBACK StyledDialogProc(HWND window, UINT message, WPARAM wp, LPARAM lp) {
    auto* state = static_cast<BannerStyle*>(GetPropW(window, kStateKey));
    if (!state) return FALSE;
    if (message == WM_NCCALCSIZE && wp) {
        SetWindowLongPtrW(window, DWLP_MSGRESULT, 0);
        return TRUE;
    }
    if (message == WM_NCHITTEST) {
        SetWindowLongPtrW(window, DWLP_MSGRESULT, HTCAPTION);
        return TRUE;
    }
    if (message == WM_PAINT || message == WM_PRINTCLIENT) {
        PAINTSTRUCT paint{};
        HDC dc = message == WM_PAINT ? BeginPaint(window, &paint) : reinterpret_cast<HDC>(wp);
        RECT bounds{};
        GetClientRect(window, &bounds);
        FillRect(dc, &bounds, state->brush);
        if (message == WM_PAINT) EndPaint(window, &paint);
        return TRUE;
    }
    if (message == WM_CTLCOLORDLG || message == WM_CTLCOLORSTATIC) {
        const auto dc = reinterpret_cast<HDC>(wp);
        SetTextColor(dc, state->foreground);
        SetBkColor(dc, state->background);
        return reinterpret_cast<INT_PTR>(state->brush);
    }
    const INT_PTR result = state->previous(window, message, wp, lp);
    if (message == WM_NCDESTROY) {
        RemovePropW(window, kStateKey);
        if (state->font) DeleteObject(state->font);
        if (state->brush) DeleteObject(state->brush);
        if (state->titleFont) DeleteObject(state->titleFont);
        if (state->bitmap) DeleteObject(state->bitmap);
        delete state;
    }
    return result;
}

INT_PTR CALLBACK BaseDialogProc(HWND window, UINT message, WPARAM, LPARAM) {
    if (message == WM_CLOSE) {
        DestroyWindow(window);
        return TRUE;
    }
    if (message == WM_DESTROY) {
        PostQuitMessage(0);
        return TRUE;
    }
    return FALSE;
}

UINT WindowDpi(HWND window) {
    const HMODULE user = GetModuleHandleW(L"user32.dll");
#pragma warning(push)
#pragma warning(disable: 4191)
    const auto getDpi = reinterpret_cast<decltype(&GetDpiForWindow)>(GetProcAddress(user, "GetDpiForWindow"));
#pragma warning(pop)
    const UINT dpi = getDpi ? getDpi(window) : 96;
    return dpi > 0 ? dpi : 96;
}

HICON LoadInstallerIcon(LPCWSTR installer, int size) {
    HICON icon = nullptr;
    const HMODULE user = GetModuleHandleW(L"user32.dll");
    using PrivateExtractIconsFn = UINT(WINAPI*)(LPCWSTR, int, int, int, HICON*, UINT*, UINT, UINT);
#pragma warning(push)
#pragma warning(disable: 4191)
    const auto extract = reinterpret_cast<PrivateExtractIconsFn>(GetProcAddress(user, "PrivateExtractIconsW"));
#pragma warning(pop)
    if (extract) {
        UINT id = 0;
        if (extract(installer, 0, size, size, &icon, &id, 1, LR_DEFAULTCOLOR) == 1 && icon) {
            return icon;
        }
    }
    ExtractIconExW(installer, 0, &icon, nullptr, 1);
    return icon;
}

void StyleRestartBanner(HWND window, LPCWSTR text, LPCWSTR locale, LPCWSTR face,
        int logicalFontSize, COLORREF background, COLORREF foreground, UINT dpi) {
    const HWND label = GetDlgItem(window, kBodyId);
    const HWND icon = GetDlgItem(window, kIconId);
    const HWND title = GetDlgItem(window, kTitleId);
    if (!label || !icon || !title) return;

    const auto px = [dpi](int value) { return MulDiv(value, static_cast<int>(dpi), 96); };
    auto* state = new (std::nothrow) BannerStyle{
        reinterpret_cast<DLGPROC>(GetWindowLongPtrW(window, DWLP_DLGPROC)),
        CreateSolidBrush(background),
        CreateFontW(-px(logicalFontSize), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, face),
        CreateFontW(-px(16), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
            OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, face),
        background,
        foreground,
        nullptr,
    };
    if (!state) return;
    if (!state->brush || !state->titleFont || !state->font || !SetPropW(window, kStateKey, state)) {
        if (state->font) DeleteObject(state->font);
        if (state->brush) DeleteObject(state->brush);
        if (state->titleFont) DeleteObject(state->titleFont);
        delete state;
        return;
    }

    SetWindowLongPtrW(window, DWLP_DLGPROC, reinterpret_cast<LONG_PTR>(&StyledDialogProc));
    const int padding = px(20);
    const int gap = px(12);
    const int iconSize = px(32);
    const int width = px(388);
    const int bodyWidth = width - 2 * padding - gap - iconSize;

    RECT paragraph{0, 0, bodyWidth, 0};
    HDC dc = GetDC(window);
    if (dc) {
        HGDIOBJ previous = SelectObject(dc, state->font);
        DrawTextW(dc, text, -1, &paragraph, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX | DT_EDITCONTROL);
        SelectObject(dc, previous);
        ReleaseDC(window, dc);
    }

    HBITMAP bitmap = RenderParagraphBitmap(window, text, face, locale, logicalFontSize, bodyWidth, dpi, background, foreground, paragraph.bottom);
    state->bitmap = bitmap;

    const int titleHeight = px(22);
    const int titleGap = px(4);
    const int textHeight = titleHeight + titleGap + paragraph.bottom;
    const int height = 2 * padding + std::max<int>(iconSize, textHeight);

    SetWindowLongPtrW(window, GWL_STYLE, GetWindowLongPtrW(window, GWL_STYLE) & ~DS_MODALFRAME);
    SetWindowLongPtrW(window, GWL_EXSTYLE, GetWindowLongPtrW(window, GWL_EXSTYLE) & ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE));
    const BOOL dark = background != RGB(255, 255, 255);
    const DwmApi& dwm = DwmApi::Load();
    if (dwm.setAttr) {
        dwm.setAttr(window, kDwmwaUseImmersiveDarkMode, &dark, sizeof(dark));
    }
    ApplyDwmFrame(window);

    RECT client{}, outer{};
    GetClientRect(window, &client);
    GetWindowRect(window, &outer);
    const int newWidth = width + outer.right - outer.left - client.right;
    const int newHeight = height + outer.bottom - outer.top - client.bottom;
    SetWindowPos(window, nullptr,
        (outer.left + outer.right - newWidth) / 2,
        (outer.top + outer.bottom - newHeight) / 2,
        newWidth, newHeight, SWP_NOACTIVATE | SWP_NOZORDER);

    SetWindowLongPtrW(title, GWL_STYLE, (GetWindowLongPtrW(title, GWL_STYLE) & ~SS_TYPEMASK) | SS_LEFT | SS_NOPREFIX);
    SetWindowTextW(title, kProductTitle);
    SendMessageW(title, WM_SETFONT, reinterpret_cast<WPARAM>(state->titleFont), FALSE);
    SetWindowPos(title, nullptr, padding + iconSize + gap, (height - textHeight) / 2,
        bodyWidth, titleHeight, SWP_NOZORDER | SWP_SHOWWINDOW);

    const LONG_PTR labelStyle = GetWindowLongPtrW(label, GWL_STYLE);
    SetWindowLongPtrW(label, GWL_STYLE, (labelStyle & ~SS_TYPEMASK) | SS_LEFT | SS_NOPREFIX | SS_EDITCONTROL);
    SendMessageW(label, WM_SETFONT, reinterpret_cast<WPARAM>(state->font), FALSE);
    SetWindowPos(icon, nullptr, padding, (height - iconSize) / 2, iconSize, iconSize, SWP_NOZORDER);
    SetWindowPos(label, nullptr, padding + iconSize + gap, (height - textHeight) / 2 + titleHeight + titleGap,
        bodyWidth, paragraph.bottom, SWP_NOZORDER);
    if (bitmap) {
        SetWindowLongPtrW(label, GWL_STYLE, (GetWindowLongPtrW(label, GWL_STYLE) & ~SS_TYPEMASK) | SS_BITMAP);
        SendMessageW(label, STM_SETIMAGE, IMAGE_BITMAP, reinterpret_cast<LPARAM>(bitmap));
    }
    RedrawWindow(window, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN | RDW_UPDATENOW);
}

bool ParseCommandLine(LPCWSTR raw, std::wstring& installer, long& language, std::wstring& theme, std::wstring& text) {
    if (!raw) return false;
    const wchar_t* cursor = raw;
    while (*cursor == L' ') ++cursor;
    // Skip argv[0] (helper executable path).
    if (*cursor == L'"') {
        ++cursor;
        while (*cursor && *cursor != L'"') ++cursor;
        if (*cursor != L'"') return false;
        ++cursor;
    } else {
        while (*cursor && *cursor != L' ') ++cursor;
    }
    while (*cursor == L' ') ++cursor;
    if (*cursor != L'"') return false;
    const wchar_t* installerStart = ++cursor;
    const wchar_t* installerEnd = wcschr(installerStart, L'"');
    if (!installerEnd || installerEnd[1] != L' ') return false;
    installer.assign(installerStart, installerEnd);

    wchar_t* afterLang = nullptr;
    language = wcstol(installerEnd + 2, &afterLang, 10);
    if (!afterLang || *afterLang != L' ') return false;
    const wchar_t* themeStart = afterLang + 1;
    const wchar_t* themeEnd = wcschr(themeStart, L' ');
    if (!themeEnd || themeEnd[1] == L'\0') return false;
    theme.assign(themeStart, themeEnd);
    text.assign(themeEnd + 1);
    return !installer.empty() && !text.empty();
}

} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, LPWSTR, int) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);

    std::wstring installer;
    long language = 0;
    std::wstring theme;
    std::wstring text;
    if (!ParseCommandLine(GetCommandLineW(), installer, language, theme, text)) {
        return 0;
    }

    const bool dark = theme == L"dark"
        ? true
        : (theme == L"light" ? false : DetectSystemDarkTheme());

    wchar_t locale[LOCALE_NAME_MAX_LENGTH]{};
    LCIDToLocaleName(MAKELCID(language, SORT_DEFAULT), locale, ARRAYSIZE(locale), 0);

#pragma warning(push)
#pragma warning(disable: 4191)
    const auto setDpi = reinterpret_cast<decltype(&SetThreadDpiAwarenessContext)>(
        GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetThreadDpiAwarenessContext"));
#pragma warning(pop)
    if (setDpi) setDpi(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

    struct {
        DLGTEMPLATE dialog;
        WORD menu;
        WORD cls;
        WORD title;
    } layout{};
    layout.dialog.style = WS_POPUP | DS_CENTER | DS_MODALFRAME;
    layout.dialog.dwExtendedStyle = WS_EX_APPWINDOW;
    layout.dialog.cx = 180;
    layout.dialog.cy = 50;

    HWND window = CreateDialogIndirectParamW(instance, &layout.dialog, nullptr, BaseDialogProc, 0);
    if (!window) return 0;
    SetWindowTextW(window, kProductTitle);

    const DWORD style = WS_CHILD | WS_VISIBLE;
    HWND image = CreateWindowW(L"STATIC", L"", style | SS_ICON | SS_REALSIZECONTROL, 0, 0, 0, 0, window,
        reinterpret_cast<HMENU>(static_cast<INT_PTR>(kIconId)), instance, nullptr);
    HWND title = CreateWindowW(L"STATIC", L"", style, 0, 0, 0, 0, window,
        reinterpret_cast<HMENU>(static_cast<INT_PTR>(kTitleId)), instance, nullptr);
    HWND label = CreateWindowW(L"STATIC", text.c_str(), style, 0, 0, 0, 0, window,
        reinterpret_cast<HMENU>(static_cast<INT_PTR>(kBodyId)), instance, nullptr);
    if (!image || !title || !label) {
        DestroyWindow(window);
        return 0;
    }

    const UINT dpi = WindowDpi(window);
    const int iconSize = MulDiv(32, static_cast<int>(dpi), 96);
    HICON large = LoadInstallerIcon(installer.c_str(), iconSize);
    HICON smallIcon = LoadInstallerIcon(installer.c_str(), MulDiv(16, static_cast<int>(dpi), 96));
    if (large) {
        SendMessageW(image, STM_SETICON, reinterpret_cast<WPARAM>(large), 0);
        SendMessageW(window, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(large));
    }
    if (smallIcon) {
        SendMessageW(window, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(smallIcon));
    }

    StyleRestartBanner(window, text.c_str(), locale, L"Microsoft YaHei UI", 14,
        dark ? RGB(21, 21, 23) : RGB(255, 255, 255),
        dark ? RGB(255, 255, 255) : RGB(15, 17, 21),
        dpi);

    if (GetPropW(window, kStateKey)) {
        ShowWindow(window, SW_SHOWNOACTIVATE);
        MSG message{};
        while (GetMessageW(&message, nullptr, 0, 0) > 0) {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }

    if (IsWindow(window)) DestroyWindow(window);
    if (large) DestroyIcon(large);
    if (smallIcon) DestroyIcon(smallIcon);
    return 0;
}
