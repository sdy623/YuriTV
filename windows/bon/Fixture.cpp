// Test-only, file-backed DLL. Never included in the application or Setup.
#include <windows.h>
// Viewer headers declare the factory as dllimport. Provide our own export below.
#define CreateBonDriver ViewerFactoryDeclaration
#include "IBonDriver2.h"
#undef CreateBonDriver
#include <cstdio>
#include <cstring>
#include <string>

static std::wstring folder;
#if defined(REF_PT3) || defined(REF_PX4)
#include "ReferenceTables.h"
#endif
BOOL WINAPI DllMain(HINSTANCE module, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        wchar_t path[MAX_PATH]{};
        GetModuleFileNameW(module, path, MAX_PATH);
        folder = path;
        folder.resize(folder.find_last_of(L'\\')+1);
    }
    return TRUE;
}
static void trace(const char* action) {
    FILE* f = nullptr;
    if (!_wfopen_s(&f,(folder+L"trace.log").c_str(),L"ab")) {
        fprintf(f, "%s\n", action);
        fclose(f);
    }
}
static bool flag(LPCWSTR file) {
    return GetFileAttributesW((folder+file).c_str()) != INVALID_FILE_ATTRIBUTES;
}

class Test final : public IBonDriver2 {
    FILE* stream = nullptr;
    DWORD space = 0, index = 0;
    BYTE data[188*48-3]; // Intentionally fragment packets at DLL buffer boundaries.
public:
    const BOOL OpenTuner() override {
        trace("open");
#if defined(REF_PT3) || defined(REF_PX4)
        return table.open();
#else
        return !flag(L"busy");
#endif
    }
    void CloseTuner() override {trace("close"); if (stream) fclose(stream); stream=nullptr;}
    const BOOL SetChannel(BYTE) override {return FALSE;}
    const float GetSignalLevel() override {return 19.25f;}
    const DWORD WaitTsStream(DWORD) override {Sleep(15); return WAIT_OBJECT_0;}
    const DWORD GetReadyCount() override {return 1;}
    const BOOL GetTsStream(BYTE* dest,DWORD* size,DWORD* remain) override {
        BYTE* p = nullptr;
        if (!GetTsStream(&p,size,remain)) return FALSE;
        memcpy(dest,p,*size);
        return TRUE;
    }
    const BOOL GetTsStream(BYTE** block,DWORD* size,DWORD* remain) override {
        if(flag(L"hang")) Sleep(30000);
        if(flag(L"crash")) ExitProcess(44);
        if(!stream || flag(L"silent")) return FALSE;
        if(feof(stream)) rewind(stream);
        *size = static_cast<DWORD>(fread(data,1,sizeof data,stream));
        *block=data;
        *remain=0;
        return *size!=0;
    }
    void PurgeTsStream() override {trace("purge");}
    void Release() override {trace("release"); delete this;}
    LPCTSTR GetTunerName() override {return L"Yuri TV offline test";}
    const BOOL IsTunerOpening() override {return TRUE;}
#if defined(REF_PT3) || defined(REF_PX4)
    ReferenceTable table;
    LPCTSTR EnumTuningSpace(DWORD s) override {return table.name(s);}
    LPCTSTR EnumChannelName(DWORD s,DWORD c) override {return table.name(s,c);}
    const BOOL SetChannel(DWORD s,DWORD c) override {
        if(s!=0||c!=(table.bs?0:9)||!table.name(s,c))return FALSE;
        if(stream) fclose(stream);
        space=s; index=c;
        _wfopen_s(&stream,(folder+(table.bs?L"bs.ts":L"ground.ts")).c_str(),L"rb");
        return stream!=nullptr;
    }
#else
    LPCTSTR EnumTuningSpace(DWORD s) override {return s==0?L"地上デジタル":s==1?L"BS":s==2?L"CS":nullptr;}
    LPCTSTR EnumChannelName(DWORD s,DWORD c) override {
        if(c>0||s>2) return nullptr;
        return s==0?L"UHF 22":s==1?L"BS01":L"CS02";
    }
    const BOOL SetChannel(DWORD s,DWORD c) override {
        trace(s==0?"tune-t":s==1?"tune-bs":"tune-other");
        if(s>1||c||flag(L"reject")) return FALSE;
        if(stream) fclose(stream);
        space=s; index=c;
        _wfopen_s(&stream,(folder+(s?L"bs.ts":L"ground.ts")).c_str(),L"rb");
        return stream!=nullptr;
    }
#endif
    const DWORD GetCurSpace() override {return space;}
    const DWORD GetCurChannel() override {return index;}
};

extern "C" __declspec(dllexport) IBonDriver* CreateBonDriver() {
    trace("create");
    return new Test();
}
