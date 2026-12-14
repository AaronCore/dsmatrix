#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <tlhelp32.h>
#include <cwchar>
#include <new>
#include <string>
#include <vector>

namespace {

constexpr wchar_t kExtendedPrefix[] = L"\\\\?\\";
constexpr wchar_t kExtendedUncPrefix[] = L"\\\\?\\UNC\\";

std::wstring StripExtendedPrefix(const std::wstring& path) {
    if (path.size() >= 8 && _wcsnicmp(path.c_str(), kExtendedUncPrefix, 8) == 0) {
        return L"\\\\" + path.substr(8);
    }
    if (path.size() >= 4 && wcsncmp(path.c_str(), kExtendedPrefix, 4) == 0) {
        return path.substr(4);
    }
    return path;
}

std::wstring ToExtendedPath(const std::wstring& path) {
    if (path.size() < 240) return path;
    if (path.size() >= 4 && wcsncmp(path.c_str(), kExtendedPrefix, 4) == 0) return path;
    if (path.size() >= 2 && path[0] == L'\\' && path[1] == L'\\') {
        return std::wstring(kExtendedUncPrefix) + path.substr(2);
    }
    if (path.size() >= 3 && path[1] == L':' && (path[2] == L'\\' || path[2] == L'/')) {
        return std::wstring(kExtendedPrefix) + path;
    }
    return path;
}

std::wstring NormalizePath(LPCWSTR raw) {
    if (!raw || !*raw) return L"";
    std::wstring input(raw);
    for (wchar_t& ch : input) {
        if (ch == L'/') ch = L'\\';
    }
    const std::wstring query = ToExtendedPath(input);

    DWORD fullLen = GetFullPathNameW(query.c_str(), 0, nullptr, nullptr);
    std::wstring full = query;
    if (fullLen > 0) {
        std::vector<wchar_t> buf(fullLen + 1, 0);
        const DWORD written = GetFullPathNameW(query.c_str(), fullLen + 1, buf.data(), nullptr);
        if (written > 0 && written <= fullLen) {
            full.assign(buf.data(), written);
        }
    }

    const std::wstring longQuery = ToExtendedPath(full);
    DWORD longLen = GetLongPathNameW(longQuery.c_str(), nullptr, 0);
    std::wstring resolved = full;
    if (longLen > 0) {
        std::vector<wchar_t> buf(longLen + 1, 0);
        const DWORD written = GetLongPathNameW(longQuery.c_str(), buf.data(), longLen + 1);
        if (written > 0 && written <= longLen) {
            resolved.assign(buf.data(), written);
        }
    }

    resolved = StripExtendedPrefix(resolved);
    while (resolved.size() > 3 && resolved.back() == L'\\') {
        resolved.pop_back();
    }
    return resolved;
}

bool QueryProcessPath(HANDLE process, std::wstring& out) {
    DWORD size = 512;
    for (int attempt = 0; attempt < 8; ++attempt) {
        std::vector<wchar_t> buf(size, 0);
        DWORD count = size;
        if (QueryFullProcessImageNameW(process, 0, buf.data(), &count)) {
            out.assign(buf.data(), count);
            return true;
        }
        if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size >= 32768) {
            return false;
        }
        size = size * 2 <= 32768 ? size * 2 : 32768;
    }
    return false;
}

std::wstring SystemDirectoryPath() {
    UINT needed = GetSystemDirectoryW(nullptr, 0);
    if (needed == 0) return L"";
    std::vector<wchar_t> buf(needed + 1, 0);
    const UINT written = GetSystemDirectoryW(buf.data(), needed + 1);
    if (written == 0 || written > needed) return L"";
    return std::wstring(buf.data(), written);
}

std::vector<std::wstring> ParseCommandLineArgs(LPCWSTR cmdLine) {
    std::vector<std::wstring> args;
    if (!cmdLine) return args;
    const wchar_t* p = cmdLine;
    while (*p) {
        while (*p == L' ' || *p == L'\t') ++p;
        if (!*p) break;
        std::wstring token;
        bool inQuotes = false;
        while (*p) {
            if (!inQuotes && (*p == L' ' || *p == L'\t')) break;
            if (*p == L'\\') {
                size_t slashes = 0;
                while (*p == L'\\') {
                    ++slashes;
                    ++p;
                }
                if (*p == L'"') {
                    token.append(slashes / 2, L'\\');
                    if (slashes % 2 == 1) {
                        token.push_back(L'"');
                        ++p;
                    } else {
                        inQuotes = !inQuotes;
                        ++p;
                    }
                } else {
                    token.append(slashes, L'\\');
                }
            } else if (*p == L'"') {
                inQuotes = !inQuotes;
                ++p;
            } else {
                token.push_back(*p);
                ++p;
            }
        }
        args.push_back(std::move(token));
    }
    return args;
}

std::wstring ResolveReadyMarkerPath() {
    constexpr wchar_t kFlagPrefix[] = L"--dsh-ready-file=";
    constexpr size_t kFlagPrefixLen = 17;
    constexpr wchar_t kFlagName[] = L"--dsh-ready-file";
    const auto args = ParseCommandLineArgs(GetCommandLineW());
    for (size_t i = 1; i < args.size(); ++i) {
        const std::wstring& arg = args[i];
        if (arg.size() > kFlagPrefixLen && _wcsnicmp(arg.c_str(), kFlagPrefix, kFlagPrefixLen) == 0) {
            return arg.substr(kFlagPrefixLen);
        }
        if (_wcsicmp(arg.c_str(), kFlagName) == 0 && i + 1 < args.size() && !args[i + 1].empty()) {
            return args[i + 1];
        }
    }
    DWORD needed = GetEnvironmentVariableW(L"DSH_INSTALLER_READY_FILE", nullptr, 0);
    if (needed > 1) {
        std::vector<wchar_t> buf(needed, 0);
        const DWORD written = GetEnvironmentVariableW(L"DSH_INSTALLER_READY_FILE", buf.data(), needed);
        if (written > 0 && written < needed) {
            return std::wstring(buf.data(), written);
        }
    }
    return L"";
}

} // namespace

// Check whether any running process resides under `installDir`.
// Returns 0 when at least one process under `installDir` is running,
// 1 when confirmed absent, and -1 when enumeration failed or a same-named
// `mainExeName` process could not be queried (triggering the NSIS fallback).
extern "C" __declspec(dllexport) int __cdecl InstallerFindProcess(LPCWSTR installDir, LPCWSTR mainExeName) noexcept {
    try {
        if (!installDir || !*installDir) return -1;
        std::wstring root = NormalizePath(installDir);
        if (root.empty()) return -1;
        if (root.back() != L'\\') root.push_back(L'\\');

        HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapshot == INVALID_HANDLE_VALUE) return -1;

        PROCESSENTRY32W entry{};
        entry.dwSize = sizeof(entry);
        int result = 1;
        bool sawUncertainMain = false;
        const DWORD selfPid = GetCurrentProcessId();

        BOOL present = Process32FirstW(snapshot, &entry);
        while (present) {
            if (entry.th32ProcessID != 0 && entry.th32ProcessID != selfPid) {
                const bool matchesMainName = mainExeName && *mainExeName && _wcsicmp(entry.szExeFile, mainExeName) == 0;
                HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
                if (!process) {
                    if (matchesMainName && GetLastError() == ERROR_ACCESS_DENIED) {
                        sawUncertainMain = true;
                    }
                } else {
                    std::wstring image;
                    if (QueryProcessPath(process, image)) {
                        const std::wstring normalized = NormalizePath(image.c_str());
                        if (normalized.size() >= root.size() &&
                            _wcsnicmp(normalized.c_str(), root.c_str(), root.size()) == 0) {
                            result = 0;
                        }
                    } else if (matchesMainName) {
                        DWORD exitCode = 0;
                        if (GetExitCodeProcess(process, &exitCode) && exitCode == STILL_ACTIVE) {
                            sawUncertainMain = true;
                        }
                    }
                    CloseHandle(process);
                    if (result == 0) break;
                }
            }
            present = Process32NextW(snapshot, &entry);
        }

        if (result == 1) {
            if (!present && GetLastError() != ERROR_NO_MORE_FILES) {
                result = -1;
            } else if (sawUncertainMain) {
                result = -1;
            }
        }
        CloseHandle(snapshot);
        return result;
    } catch (const std::bad_alloc&) {
        return -1;
    }
}

// Launch the standalone status window executable inside a private Job Object from
// its first instruction with System32 as its working directory so $INSTDIR is never locked.
extern "C" __declspec(dllexport) HANDLE __cdecl InstallerStartStatusApp(
        LPCWSTR helperExe, LPCWSTR installerExe, int language, LPCWSTR theme, LPCWSTR text) noexcept {
    try {
        if (!helperExe || !*helperExe || !installerExe || !*installerExe || !text) return nullptr;
        const std::wstring systemDir = SystemDirectoryPath();
        if (systemDir.empty()) return nullptr;
        const wchar_t* resolvedTheme = L"auto";
        if (theme && _wcsicmp(theme, L"dark") == 0) resolvedTheme = L"dark";
        else if (theme && _wcsicmp(theme, L"light") == 0) resolvedTheme = L"light";

        HANDLE job = CreateJobObjectW(nullptr, nullptr);
        if (!job) return nullptr;

        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
            CloseHandle(job);
            return nullptr;
        }

        SIZE_T bytes = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &bytes);
        auto* attributes = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(HeapAlloc(GetProcessHeap(), 0, bytes));
        if (!attributes) {
            CloseHandle(job);
            return nullptr;
        }

        bool started = false;
        if (InitializeProcThreadAttributeList(attributes, 1, 0, &bytes)) {
            if (UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job, sizeof(HANDLE), nullptr, nullptr)) {
                std::wstring command = L"\"";
                command += helperExe;
                command += L"\" \"";
                command += installerExe;
                command += L"\" ";
                command += std::to_wstring(language);
                command += L" ";
                command += resolvedTheme;
                command += L" ";
                command += text;

                STARTUPINFOEXW startup{};
                startup.StartupInfo.cb = sizeof(startup);
                startup.lpAttributeList = attributes;
                PROCESS_INFORMATION process{};
                started = CreateProcessW(
                    helperExe,
                    &command[0],
                    nullptr,
                    nullptr,
                    FALSE,
                    EXTENDED_STARTUPINFO_PRESENT,
                    nullptr,
                    systemDir.c_str(),
                    &startup.StartupInfo,
                    &process) != FALSE;
                if (started) {
                    CloseHandle(process.hThread);
                    CloseHandle(process.hProcess);
                }
            }
            DeleteProcThreadAttributeList(attributes);
        }
        HeapFree(GetProcessHeap(), 0, attributes);

        if (!started) {
            CloseHandle(job);
            return nullptr;
        }
        return job;
    } catch (const std::bad_alloc&) {
        return nullptr;
    }
}

extern "C" __declspec(dllexport) void __cdecl InstallerStopStatusApp(HANDLE job) noexcept {
    if (!job) return;
    TerminateJobObject(job, 0);
    CloseHandle(job);
}

// Atomically create the desktop updater's ready marker file from the command
// line (--dsh-ready-file=<path>, which survives UAC_RunElevated and RunAs) or
// the DSH_INSTALLER_READY_FILE environment variable. Never overwrites existing files.
// Returns 1 if created, 0 if omitted or already exists, -1 on I/O failure.
extern "C" __declspec(dllexport) int __cdecl InstallerSignalReady() noexcept {
    try {
        const std::wstring marker = ResolveReadyMarkerPath();
        if (marker.empty()) return 0;
        const std::wstring extended = ToExtendedPath(marker);
        HANDLE file = CreateFileW(
            extended.c_str(),
            GENERIC_WRITE,
            FILE_SHARE_READ,
            nullptr,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
        if (file == INVALID_HANDLE_VALUE) {
            return GetLastError() == ERROR_FILE_EXISTS ? 0 : -1;
        }
        const char content = '1';
        DWORD written = 0;
        const BOOL ok = WriteFile(file, &content, 1, &written, nullptr);
        CloseHandle(file);
        return ok && written == 1 ? 1 : -1;
    } catch (const std::bad_alloc&) {
        return -1;
    }
}
