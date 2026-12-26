// Windows BDA, integrated TS output or an explicitly paired capture filter.
// Tuner selection is by exact previously enumerated moniker, never by the order
// of connected USB devices. No arbitrary MkParseDisplayName or graph auto-render.
#pragma once
#include <dshow.h>
#include <ks.h>
#include <ksmedia.h>
#include <bdatypes.h>
#include <bdamedia.h>
#include <tuner.h>
#include <wrl/client.h>
#include <atomic>
#include <deque>
#include <limits>
#include <mutex>
#include <vector>
#ifdef YURI_BDA_TEST
#include <cstdio>
#endif

namespace bda {
using Microsoft::WRL::ComPtr;
using std::wstring;

// Qedit.h was retired. These are the two public DirectShow COM interfaces,
// in SDK vtable order. Only the streaming callback is used, never GetCurrentBuffer.
struct __declspec(uuid("0579154A-2B53-4994-B0D0-E773148EFF85")) ICallback : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE SampleCB(double, IMediaSample*) = 0;
    virtual HRESULT STDMETHODCALLTYPE BufferCB(double, BYTE*, long) = 0;
};
struct __declspec(uuid("6B652FFF-11FE-4FCE-92AD-0266B5D7C78F")) IGrabber : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE SetOneShot(BOOL) = 0;
    virtual HRESULT STDMETHODCALLTYPE SetMediaType(const AM_MEDIA_TYPE*) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetConnectedMediaType(AM_MEDIA_TYPE*) = 0;
    virtual HRESULT STDMETHODCALLTYPE SetBufferSamples(BOOL) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetCurrentBuffer(long*, long*) = 0;
    virtual HRESULT STDMETHODCALLTYPE GetCurrentSample(IMediaSample**) = 0;
    virtual HRESULT STDMETHODCALLTYPE SetCallback(ICallback*, long) = 0;
};
constexpr GUID grabberClass = {0xc1f400a0,0x3f08,0x11d3,{0x9f,0x0b,0,0x60,0x08,0x03,0x9e,0x37}};
constexpr GUID nullClass = {0xc1f400a4,0x3f08,0x11d3,{0x9f,0x0b,0,0x60,0x08,0x03,0x9e,0x37}};

template<class T>
bool create(REFCLSID cls, ComPtr<T>& ptr) {
    return SUCCEEDED(CoCreateInstance(cls, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(ptr.ReleaseAndGetAddressOf())));
}
struct Apartment {
    HRESULT hr=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    ~Apartment() { if (SUCCEEDED(hr)) CoUninitialize(); }
};

struct Device { wstring label, key; ComPtr<IMoniker> moniker; };

bool devices(std::vector<Device>& out,bool capture=false) {
#ifdef YURI_BDA_TEST
    // The isolated test executable can never bind a physical tuner.
    if (capture) {
        out.push_back({L"Yuri TV Capture",L"test-capture",{}});
        return true;
    }
    out.push_back({L"Yuri TV TS / 地デジ",L"test-ts",{}});
    out.push_back({L"Yuri TV TS / BS",L"test-bs",{}});
    return true;
#else
    ComPtr<ICreateDevEnum> dev;
    ComPtr<IEnumMoniker> seq;
    if (!create(CLSID_SystemDeviceEnum,dev)) return false;
    HRESULT hr=dev->CreateClassEnumerator(capture?KSCATEGORY_BDA_RECEIVER_COMPONENT:KSCATEGORY_BDA_NETWORK_TUNER,&seq,0);
    if (hr==S_FALSE) return true;
    if (FAILED(hr)) return false;
    ComPtr<IBindCtx> ctx;
    if (FAILED(CreateBindCtx(0,&ctx))) return false;
    ComPtr<IMoniker> m;
    while ((hr=seq->Next(1,m.ReleaseAndGetAddressOf(),nullptr))==S_OK) {
        ComPtr<IPropertyBag> bag;
        if (FAILED(m->BindToStorage(ctx.Get(),nullptr,IID_PPV_ARGS(&bag)))) continue;
        VARIANT value{};
        LPOLESTR key=nullptr;
        if (SUCCEEDED(bag->Read(L"FriendlyName",&value,nullptr)) && value.vt==VT_BSTR &&
            value.bstrVal && SUCCEEDED(m->GetDisplayName(ctx.Get(),nullptr,&key)) && key) {
            wstring label(value.bstrVal), id(key);
            if (!label.empty() && label.size()<=256 && !id.empty() && id.size()<=2048 &&
                (label+id).find_first_of(L"\r\n\t")==wstring::npos)
                out.push_back({label,id,m});
        }
        CoTaskMemFree(key);
        VariantClear(&value);
        if (out.size()>128) return false;
    }
    return hr==S_FALSE;
#endif
}

bool connect(IGraphBuilder* graph, IBaseFilter* source, IBaseFilter* sink) {
    ComPtr<IEnumPins> list;
    if (FAILED(source->EnumPins(&list))) return false;
    ComPtr<IPin> a,b;
    while (list->Next(1,a.ReleaseAndGetAddressOf(),nullptr)==S_OK) {
        PIN_DIRECTION dir;
        if (FAILED(a->QueryDirection(&dir)) || dir!=PINDIR_OUTPUT) continue;
        ComPtr<IEnumPins> targets;
        if (FAILED(sink->EnumPins(&targets))) return false;
        while (targets->Next(1,b.ReleaseAndGetAddressOf(),nullptr)==S_OK)
            if (SUCCEEDED(b->QueryDirection(&dir)) && dir==PINDIR_INPUT &&
                SUCCEEDED(graph->ConnectDirect(a.Get(),b.Get(),nullptr))) return true;
    }
    return false;
}

// A bad/stalled downstream must never block a kernel streaming callback.
// Queue overflow is reported to the viewer, not hidden as missing packets.
class Samples final : public ICallback {
    std::atomic<ULONG> refs{1};
    std::mutex mutex;
    std::deque<std::vector<BYTE>> queue;
    size_t queued=0;
    bool accepting=false;
public:
    HANDLE event=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    bool failed=false;
    ~Samples() { if (event) CloseHandle(event); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** ptr) override {
        if (!ptr) return E_POINTER;
        *ptr=nullptr;
        if (id!=IID_IUnknown && id!=__uuidof(ICallback)) return E_NOINTERFACE;
        *ptr=static_cast<ICallback*>(this);
        AddRef(); return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count=--refs; if (!count) delete this; return count;
    }
    HRESULT STDMETHODCALLTYPE BufferCB(double,BYTE*,long) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SampleCB(double,IMediaSample* sample) override {
        BYTE* data=nullptr;
        if (!sample || FAILED(sample->GetPointer(&data))) return E_POINTER;
        return push(data,sample->GetActualDataLength());
    }
    HRESULT push(const BYTE* data, long size) {
        std::lock_guard<std::mutex> guard(mutex);
        if (!accepting || size<=0) return S_OK;
        if (!data || size>4*1024*1024 || queued+size>16*1024*1024 || queue.size()>=8192) {
            failed=true; SetEvent(event); return E_FAIL;
        }
        queue.emplace_back(data,data+size);
        queued+=size; SetEvent(event); return S_OK;
    }
    void reset(bool enabled) {
        std::lock_guard<std::mutex> guard(mutex);
        accepting=enabled; queue.clear(); queued=0; failed=false; ResetEvent(event);
    }
    bool take(std::vector<BYTE>& block,DWORD& more) {
        std::lock_guard<std::mutex> guard(mutex);
        if (failed) { more=1; return false; }
        if (queue.empty()) return false;
        block=std::move(queue.front()); queue.pop_front();
        queued-=block.size(); more=static_cast<DWORD>(queue.size()); return true;
    }
};

// DirectShow uses kHz, while the rest of Yuri TV uses Hz. The DVB-T compatible
// 6 MHz profile is explicit: many Japanese drivers expose this BDA convention.
class Input {
    ComPtr<IGraphBuilder> graph;
    ComPtr<IBaseFilter> provider,filter,receiver,grab,nullsink;
    ComPtr<IMediaControl> control;
    ComPtr<ITuner> tuner;
    ComPtr<IDVBTuningSpace> space;
    ComPtr<IGrabber> reader;
    ComPtr<Samples> samples;
    std::vector<BYTE> last;
    bool satellite=false;
#ifdef YURI_BDA_TEST
    FILE* file=nullptr;
    ComPtr<IMemAllocator> memory;
#endif
    bool setup(bool compat) {
        ComPtr<ILocator> base;
        if (!create(satellite?__uuidof(DVBSTuningSpace):__uuidof(DVBTuningSpace),space) ||
            !create(satellite?__uuidof(ISDBSLocator):__uuidof(DVBTLocator),base)) return false;
        const GUID network=satellite?ISDB_S_NETWORK_TYPE:(compat?CLSID_DVBTNetworkProvider:ISDB_T_NETWORK_TYPE);
        BSTR name=SysAllocString(satellite?L"Yuri TV ISDB-S":(compat?L"Yuri TV DVB-T":L"Yuri TV ISDB-T"));
        if (!name) return false;
        bool named=SUCCEEDED(space->put_UniqueName(name)) && SUCCEEDED(space->put_FriendlyName(name));
        SysFreeString(name);
        if (!named) return false;
        if (FAILED(space->put__NetworkType(network)) ||
            FAILED(space->put_SystemType(satellite?ISDB_Satellite:(compat?DVB_Terrestrial:ISDB_Terrestrial)))) return false;
        if (satellite) {
            ComPtr<IDVBSTuningSpace> sat;
            if (FAILED(space.As(&sat)) || FAILED(sat->put_LowOscillator(10678000)) ||
                FAILED(sat->put_HighOscillator(10678000)) || FAILED(sat->put_LNBSwitch(12750000))) return false;
        }
        return SUCCEEDED(space->put_DefaultLocator(base.Get()));
    }
    bool tune(DWORD s,DWORD c,ComPtr<ITuneRequest>& request) {
        if (FAILED(space->CreateTuneRequest(&request))) return false;
        ComPtr<IDVBTuneRequest> dvb;
        if (FAILED(request.As(&dvb))) return false;
        if (satellite) {
            const long tsid=0x4000|c;
            const long carrier=(tsid>>4)&31;
            ComPtr<IISDBSLocator> loc;
            if (!create(__uuidof(ISDBSLocator),loc) || FAILED(loc->put_CarrierFrequency(11727480+38360*((carrier-1)/2))) ||
                FAILED(loc->put_SignalPolarisation(BDA_POLARISATION_CIRCULAR_R)) ||
                FAILED(dvb->put_ONID(4)) || FAILED(dvb->put_TSID(tsid)) || FAILED(dvb->put_SID(-1))) return false;
            return SUCCEEDED(request->put_Locator(loc.Get()));
        }
        ComPtr<IDVBTLocator> loc;
        if (!create(__uuidof(DVBTLocator),loc) || FAILED(loc->put_CarrierFrequency(473143+6000*(c-13))) ||
            FAILED(loc->put_Bandwidth(6)) || FAILED(dvb->put_ONID(-1)) ||
            FAILED(dvb->put_TSID(-1)) || FAILED(dvb->put_SID(-1))) return false;
        return SUCCEEDED(request->put_Locator(loc.Get()));
    }
public:
    ~Input() {
        if (samples) samples->reset(false);
        if (control) control->Stop();
        if (reader) reader->SetCallback(nullptr,0);
#ifdef YURI_BDA_TEST
        if (file) fclose(file);
        if (memory) memory->Decommit();
#endif
    }
    int open(const wstring& key,const wstring& mode,const wstring& capture) {
        satellite=mode==L"BS";
        if (!satellite && mode!=L"ISDB-T" && mode!=L"6MHz") return 20;
        std::vector<Device> list;
        if (!devices(list)) return 21;
        const Device* chosen=nullptr;
        for (auto& item:list) if (item.key==key) {
            if (chosen) return 21;
            chosen=&item;
        }
        if (!chosen) return 21;
        std::vector<Device> outputs;
        const Device* selectedOutput=nullptr;
        if (!capture.empty()) {
            if (!devices(outputs,true)) return 27;
            for (const auto& item:outputs) if (item.key==capture) {
                if (selectedOutput) return 27;
                selectedOutput=&item;
            }
            if (!selectedOutput) return 27;
        }
        if (!setup(mode==L"6MHz")) return 22;
        if (!create(CLSID_FilterGraph,graph) || !create(grabberClass,grab) || !create(nullClass,nullsink) ||
            FAILED(grab.As(&reader)) || FAILED(graph.As(&control))) return 23;
        samples.Attach(new Samples);
        AM_MEDIA_TYPE type{};
        type.majortype=MEDIATYPE_Stream;
        if (!samples->event || FAILED(reader->SetMediaType(&type)) || FAILED(reader->SetOneShot(FALSE)) ||
            FAILED(reader->SetBufferSamples(FALSE)) || FAILED(reader->SetCallback(samples.Get(),0)) ||
            FAILED(graph->AddFilter(grab.Get(),L"Transport")) || FAILED(graph->AddFilter(nullsink.Get(),L"Discard"))) return 23;
        if (!create(CLSID_NetworkProvider,provider) || FAILED(provider.As(&tuner)) ||
            FAILED(graph->AddFilter(provider.Get(),L"Network Provider"))) return 23;
#ifdef YURI_BDA_TEST
        if ((key==L"test-bs")!=satellite) return 21;
        ALLOCATOR_PROPERTIES desired{2,188*48,1,0},actual{};
        if (!create(CLSID_MemoryAllocator,memory) || FAILED(memory->SetProperties(&desired,&actual)) ||
            actual.cbBuffer < desired.cbBuffer || FAILED(memory->Commit())) return 23;
#else
        if (FAILED(chosen->moniker->BindToObject(nullptr,nullptr,IID_PPV_ARGS(&filter))) ||
            FAILED(graph->AddFilter(filter.Get(),L"Selected tuner"))) return 24;
        if (!connect(graph.Get(),provider.Get(),filter.Get())) return 22;
        if (selectedOutput) {
            if (FAILED(selectedOutput->moniker->BindToObject(nullptr,nullptr,IID_PPV_ARGS(&receiver))) ||
                FAILED(graph->AddFilter(receiver.Get(),L"Selected capture")) ||
                !connect(graph.Get(),filter.Get(),receiver.Get())) return 27;
        }
        if (!connect(graph.Get(),selectedOutput?receiver.Get():filter.Get(),grab.Get()) ||
            !connect(graph.Get(),grab.Get(),nullsink.Get())) return 25;
        // Generic NetworkProvider derives its supported networks from a connected
        // tuner. Setting a space on an unconnected provider returns E_INVALIDARG.
        if (FAILED(tuner->put_TuningSpace(space.Get()))) return 22;
#endif
        return 0;
    }
    const wchar_t* EnumTuningSpace(DWORD) { return nullptr; } // Plans live in receiver_bda.py.
    const wchar_t* EnumChannelName(DWORD s,DWORD c) {
        const DWORD carrier=(c>>4)&31;
        bool valid=satellite ? (s==4 && c<4096 && carrier<=23 && carrier%2) : (s==0 && c>=13 && c<=52);
        return valid?L"TS":nullptr;
    }
    bool SetChannel(DWORD s,DWORD c) {
        samples->reset(false);
        ComPtr<ITuneRequest> request;
        if (!tune(s,c,request)) return false;
        if (FAILED(control->Stop())) return false;
#ifdef YURI_BDA_TEST
        ComPtr<ILocator> loc;
        long frequency=0;
        if (FAILED(request->get_Locator(&loc)) || FAILED(loc->get_CarrierFrequency(&frequency))) return false;
        if (file) { fclose(file); file=nullptr; }
        if (satellite) {
            ComPtr<IDVBTuneRequest> req;
            long tid=0;
            if (FAILED(request.As(&req)) || FAILED(req->get_TSID(&tid)) || tid!=16400 || frequency!=11727480) return false;
        } else if (frequency!=527143) return false;
        return !_wfopen_s(&file,satellite?L"bs.ts":L"ground.ts",L"rb") && file;
#else
        if (FAILED(tuner->put_TuneRequest(request.Get()))) return false;
        samples->reset(true);
        return SUCCEEDED(control->Run());
#endif
    }
    void PurgeTsStream() {
#ifdef YURI_BDA_TEST
        samples->reset(true);
#endif
        // The running graph was drained before the retune. Don't drop a fresh PAT.
    }
    float GetSignalLevel() { return std::numeric_limits<float>::quiet_NaN(); }
    void WaitTsStream(DWORD ms) {
#ifdef YURI_BDA_TEST
        ComPtr<IMediaSample> sample;
        BYTE* data=nullptr;
        if (FAILED(memory->GetBuffer(&sample,nullptr,nullptr,0)) || FAILED(sample->GetPointer(&data))) return;
        Sleep(12);
        size_t size=fread(data,1,188*48-3,file);
        if (!size) rewind(file);
        else if (SUCCEEDED(sample->SetActualDataLength(static_cast<long>(size)))) samples->SampleCB(0,sample.Get());
#else
        WaitForSingleObject(samples->event,ms);
#endif
    }
    bool GetTsStream(BYTE** data,DWORD* size,DWORD* remain) {
        if (!samples->take(last,*remain)) {
            if (!*remain) return false;
            *size=1; *data=nullptr; return true; // pump terminates on an invalid block
        }
        *data=last.data(); *size=static_cast<DWORD>(last.size()); return true;
    }
};
}
