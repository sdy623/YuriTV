// Optional offline tests only. These parsers come from separately reviewed
// source trees, not from the Studio distribution. No hardware driver is linked.
#pragma once
#ifdef REF_PT3
#include "ParseChSet.h"
#else
#include "chset.hpp"
#endif

struct ReferenceTable {
    bool bs=GetFileAttributesW((folder+L"satellite").c_str())!=INVALID_FILE_ATTRIBUTES;
#ifdef REF_PT3
    CParseChSet data;
    bool open() {return data.ParseText((folder+L"channels.txt").c_str())!=FALSE;}
    LPCWSTR name(DWORD space) {
        auto it=data.spaceMap.find(space);
        return it==data.spaceMap.end()?nullptr:it->second.wszName.c_str();
    }
    LPCWSTR name(DWORD space,DWORD channel) {
        auto it=data.chMap.find((space<<16)|channel);
        return it==data.chMap.end()?nullptr:it->second.wszName.c_str();
    }
#else
    px4::ChannelSet data;
    bool open() {return data.Load(folder+L"channels.txt",bs?px4::SystemType::ISDB_S:px4::SystemType::ISDB_T);}
    LPCWSTR name(DWORD space) {
        return data.ExistsSpace(space)?data.GetSpaceName(space).c_str():nullptr;
    }
    LPCWSTR name(DWORD space,DWORD channel) {
        return data.ExistsChannel(space,channel)?data.GetChannel(space,channel).name.c_str():nullptr;
    }
#endif
};
