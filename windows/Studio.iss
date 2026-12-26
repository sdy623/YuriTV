#define AppName "Yuri TV"
#define AppExe AppName + ".exe"
#define LegacyName "Yuri TV Studio"
#define AppVersion GetFileProductVersion(Stage + "\" + AppExe)
[Setup]
AppId={{6049E660-31D5-4F79-AC91-CB076C7C74C1}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=LibreYuriTV
VersionInfoVersion={#GetFileVersion(Stage + "\" + AppExe)}
VersionInfoProductTextVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\LibreYuriTV\{#AppName}
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
AppPublisherURL=https://github.com/sdy623/YuriTV
AppSupportURL=https://github.com/sdy623/YuriTV/issues
SetupIconFile=..\app\assets\app-icon.ico
UninstallDisplayIcon={app}\{#AppExe}
AppMutex=Local\LibreYuriTV.Studio
CloseApplications=no
RestartApplications=no
Compression=lzma2/fast
SolidCompression=yes
OutputDir=..\dist
OutputBaseFilename=Yuri-TV-{#AppVersion}-win-x64-setup
Uninstallable=not Probe
[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion; Excludes: ".receiver-package.json"
[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
[Tasks]
Name: desktop; Description: "{cm:CreateDesktopIcon}"; Check: not Probe
[Icons]
Name: "{userprograms}\{#AppName} Help"; Filename: "{app}\Help\index.html"; Check: not Probe
Name: "{userprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Check: not Probe
Name: "{userprograms}\{#AppName} Playback Check"; Filename: "{app}\{#AppExe}"; Parameters: "--check"; WorkingDir: "{app}"; Check: not Probe
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Tasks: desktop; Check: not Probe
[Run]
Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: postinstall nowait skipifsilent; Check: not Probe

[Code]
function Probe: Boolean;
begin
  Result := ExpandConstant('{param:SmokeTest|0}') = '1';
end;

function ShortcutTarget(Path: String): String;
var
  Shell, Link: Variant;
begin
  Result := '';
  if not FileExists(Path) then Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(Path);
    Result := Link.TargetPath;
  except
    Log('Cannot read existing shortcut.');
  end;
end;

procedure RetainPortableData(Name: String);
var
  Target, Folder, Previous, Data, Pointer: String;
begin
  { Keep existing settings and recordings in place, including pre-rename shortcuts. }
  Data := ExpandConstant('{localappdata}\LibreYuriTV\Studio');
  Pointer := Data + '\receiver-directory.txt';
  if FileExists(Pointer) or DirExists(Data + '\Receiver') then Exit;
  Target := ShortcutTarget(ExpandConstant('{userdesktop}\') + Name + '.lnk');
  if CompareText(ExtractFileName(Target), Name + '.exe') <> 0 then Exit;
  Folder := ExtractFileDir(ExtractFileDir(Target));
  if CompareText(ExtractFileName(Folder), 'Studio-Wave-R5') <> 0 then Exit;
  Previous := ExtractFileDir(ExtractFileDir(Folder)) + '\.receiver';
  if (Copy(Previous,2,2) <> ':\') or not DirExists(Previous) then Exit;
  ForceDirectories(Data);
  if not SaveStringToFile(Pointer, UTF8Encode(Previous), False) then
    RaiseException('Could not retain the existing Yuri TV data directory.');
end;

procedure RetireManagedLink(Folder, Suffix: String);
var
  OldPath, NewPath: String;
begin
  OldPath := ExpandConstant(Folder) + '\{#LegacyName}' + Suffix + '.lnk';
  NewPath := ExpandConstant(Folder) + '\{#AppName}' + Suffix + '.lnk';
  { Only retire a replaced installer shortcut. Never touch a portable copy. }
  if (CompareText(ShortcutTarget(NewPath), ExpandConstant('{app}\{#AppExe}')) = 0) and
     (CompareText(ShortcutTarget(OldPath), ExpandConstant('{app}\{#LegacyName}.exe')) = 0) then
    DeleteFile(OldPath);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if Probe then Exit;
  if CurStep = ssInstall then begin
    RetainPortableData('{#AppName}');
    RetainPortableData('{#LegacyName}');
  end else if CurStep = ssPostInstall then begin
    RetireManagedLink('{userprograms}', '');
    RetireManagedLink('{userprograms}', ' Playback Check');
    if WizardIsTaskSelected('desktop') then RetireManagedLink('{userdesktop}', '');
  end;
end;
