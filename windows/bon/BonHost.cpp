// Bind one user-selected MSVC BonDriver in a same-bitness child, never in
// WebView2 or the recorder. All driver calls, including Release, are serial.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <string>
#include <cstring>
#include "IBonDriver2.h"
#ifdef _WIN64
#include "Bda.h"
#endif

namespace {
HANDLE input, output;
struct Command { DWORD seq, space, channel; };
static_assert(sizeof(Command) == 12);
constexpr DWORD maxChunk = 4 * 1024 * 1024;

bool writeAll(const void* data, DWORD size) {
    auto p = static_cast<const BYTE*>(data);
    while (size) {
        DWORD n = 0;
        if (!WriteFile(output, p, size, &n, nullptr) || !n) return false;
        p += n;
        size -= n;
    }
    return true;
}

bool send(DWORD seq, char kind, const void* data = nullptr, DWORD size = 0) {
    DWORD header[] = {seq, static_cast<DWORD>(kind), size};
    return writeAll(header, sizeof header) && writeAll(data, size);
}

bool label(DWORD seq, char kind, LPCWSTR name) {
    const size_t length = wcsnlen(name, 256);
    if (length == 256) return false;
    return send(seq, kind, name, static_cast<DWORD>(length * sizeof(wchar_t)));
}

template<class Driver>
int pump(Driver& d, int invalidBlock=15) {
    DWORD current = 0, remain = 0;
    ULONGLONG nextSignal = 0;
    for (;;) {
        DWORD n = 0;
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &n, nullptr)) return 0;
        if (n >= sizeof(Command)) {
            Command cmd{};
            if (!ReadFile(input, &cmd, sizeof cmd, &n, nullptr) || n != sizeof cmd || !cmd.seq) return 0;
            current = remain = 0;
            if (cmd.space == MAXDWORD) {
                for (DWORD s = 0; s < 64; ++s) {
                    auto space = d.EnumTuningSpace(s);
                    if (!space) break;
                    if (!label(cmd.seq, 'S', space)) return 0;
                    for (DWORD c = 0; c < 4096; ++c) {
                        auto channel = d.EnumChannelName(s, c);
                        if (!channel) break;
                        if (!label(cmd.seq, 'C', channel)) return 0;
                    }
                }
                if (!send(cmd.seq, 'E')) return 0;
                continue;
            }
            if (cmd.space >= 64 || cmd.channel >= 4096 ||
                !d.EnumChannelName(cmd.space, cmd.channel) || !d.SetChannel(cmd.space, cmd.channel)) {
                if (!send(cmd.seq, 'X')) return 0;
                continue;
            }
            d.PurgeTsStream();
            current = cmd.seq;
            nextSignal = 0;
            if (!send(current, 'A')) return 0;
        }
        if (!current) { Sleep(8); continue; }
        if (GetTickCount64() >= nextSignal) {
            const float level = d.GetSignalLevel();
            if (!send(current, 'L', &level, sizeof level)) return 0;
            nextSignal = GetTickCount64() + 1000;
        }
        if (!remain) d.WaitTsStream(30);
        BYTE* block = nullptr;
        DWORD size = 0;
        remain = 0;
        if (!d.GetTsStream(&block, &size, &remain) || !size) {
            Sleep(2); // Some drivers do not implement WaitTsStream.
            continue;
        }
        if (!block || size > maxChunk) return invalidBlock;
        if (!send(current, 'D', block, size)) return 0;
    }
}
}

int wmain(int argc, wchar_t** argv) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    input = GetStdHandle(STD_INPUT_HANDLE);
    output = GetStdHandle(STD_OUTPUT_HANDLE);
    // Protect the binary pipe from drivers that log to stdout.
    SetStdHandle(STD_OUTPUT_HANDLE, GetStdHandle(STD_ERROR_HANDLE));
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_USER_DIRS);
#ifdef _WIN64
    if (argc==2 && !wcscmp(argv[1],L"--bda-list")) {
        bda::Apartment apt;
        if (FAILED(apt.hr)) return 21;
        for (bool capture:{false,true}) {
            std::vector<bda::Device> list;
            if (!bda::devices(list,capture)) return 21;
            for (const auto& device:list) {
                auto line=(capture?L"C\t":L"T\t")+device.label+L"\t"+device.key+L"\n";
                if (!writeAll(line.data(),static_cast<DWORD>(line.size()*sizeof(wchar_t)))) return 21;
            }
        }
        return 0;
    }
    if ((argc==4 || argc==5) && !wcscmp(argv[1],L"--bda")) {
        bda::Apartment apt;
        if (FAILED(apt.hr)) return 21;
        bda::Input device;
        int err=device.open(argv[3],argv[2],argc==5?argv[4]:L"");
        return err?err:pump(device,26);
    }
#endif
    if (argc!=2) return 10;
    std::wstring path(argv[1]);
    auto cookie = AddDllDirectory(path.substr(0, path.find_last_of(L"\\/")).c_str());
    if (!cookie) return 11;
    HMODULE mod = LoadLibraryExW(argv[1], nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_USER_DIRS | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!mod) return 11;
    using Factory = IBonDriver* (*)();
    auto create = reinterpret_cast<Factory>(GetProcAddress(mod, "CreateBonDriver"));
    IBonDriver* base = create ? create() : nullptr;
    int result = 12;
    if (base) {
        auto driver = dynamic_cast<IBonDriver2*>(base);
        if (driver) {
            result = 13;
            if (driver->OpenTuner()) {
                result = pump(*driver);
                driver->CloseTuner();
            }
        }
        base->Release();
    }
    FreeLibrary(mod);
    RemoveDllDirectory(cookie);
    return result;
}
