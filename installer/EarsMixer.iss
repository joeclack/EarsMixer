; Build with npm run installer:windows. Keep AppId stable across releases.
#include "version.inc.iss"
#define AppExe "EarsMixer.exe"

[Setup]
AppId={{A42F9674-2894-41BA-8BA6-729771736A80}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
DefaultDirName={autopf}\EarsMixer
UsePreviousAppDir=yes
DefaultGroupName={#AppName}
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.14393
LicenseFile=..\LICENSE
SetupIconFile=..\web\images\favicon.ico
UninstallDisplayIcon={app}\{#AppExe}
OutputDir=..\dist
OutputBaseFilename={#OutputBase}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern polar hidebevels dynamic 
CloseApplications=yes
CloseApplicationsFilter=*.exe
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked
Name: "traystartup"; Description: "Show the EarsMixer tray icon when signing in"; GroupDescription: "Startup:"

[Files]
; Extracted during upgrade preparation, before any installed binaries are replaced.
Source: "..\dist\windows\EarsMixerTray.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\windows\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\windows\EarsMixerService.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "EarsMixerService.xml"; DestDir: "{app}"; Flags: onlyifdoesntexist
Source: "..\dist\windows\WinSW-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\web\images\favicon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\EarsMixer tray"; Filename: "{app}\EarsMixerTray.exe"; WorkingDir: "{app}"; IconFilename: "{app}\favicon.ico"
Name: "{group}\Settings folder"; Filename: "{commonappdata}\EarsMixer"
Name: "{group}\Uninstall EarsMixer"; Filename: "{uninstallexe}"
Name: "{autodesktop}\EarsMixer Service Manager"; Filename: "{app}\EarsMixerTray.exe"; WorkingDir: "{app}"; IconFilename: "{app}\favicon.ico"; Tasks: desktopicon
Name: "{commonstartup}\EarsMixer tray"; Filename: "{app}\EarsMixerTray.exe"; WorkingDir: "{app}"; Tasks: traystartup

[InstallDelete]
Type: files; Name: "{group}\Settings and plugins.lnk"
Type: files; Name: "{autodesktop}\Ears Mixer.lnk"; Tasks: desktopicon
Type: files; Name: "{autodesktop}\Start Ears Mixer Tray App.lnk"; Tasks: desktopicon
Type: files; Name: "{commonstartup}\Ears Mixer tray.lnk"
Type: files; Name: "{commonprograms}\Ears Mixer\Ears Mixer tray.lnk"
Type: files; Name: "{commonprograms}\Ears Mixer\Settings and plugins.lnk"
Type: files; Name: "{commonprograms}\Ears Mixer\Uninstall Ears Mixer.lnk"
Type: files; Name: "{commonprograms}\OSCWebMixer2 - Ears Mixer\Start Ears Mixer server.lnk"
Type: files; Name: "{commonprograms}\OSCWebMixer2 - Ears Mixer\Ears Mixer tray.lnk"
Type: files; Name: "{commonprograms}\OSCWebMixer2 - Ears Mixer\Open admin dashboard.lnk"
Type: files; Name: "{commonprograms}\OSCWebMixer2 - Ears Mixer\Settings and plugins.lnk"
Type: files; Name: "{commonprograms}\OSCWebMixer2 - Ears Mixer\Uninstall Ears Mixer.lnk"

[Dirs]
; Runtime data lives outside {app} and is retained on uninstall.
Name: "{commonappdata}\EarsMixer"; Flags: uninsneveruninstall
Name: "{commonappdata}\EarsMixer\config"; Flags: uninsneveruninstall
Name: "{commonappdata}\EarsMixer\data"; Flags: uninsneveruninstall
Name: "{commonappdata}\EarsMixer\logs"; Flags: uninsneveruninstall

[Run]
Filename: "{app}\EarsMixerTray.exe"; Description: "Show EarsMixer tray icon"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{app}\EarsMixerTray.exe"; Parameters: "--exit"; Flags: runhidden skipifdoesntexist; RunOnceId: "CloseTray"
Filename: "{app}\EarsMixerService.exe"; Parameters: "stopwait"; Flags: runhidden skipifdoesntexist; RunOnceId: "StopService"
Filename: "{app}\EarsMixerService.exe"; Parameters: "uninstall"; Flags: runhidden skipifdoesntexist; RunOnceId: "RemoveService"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""EarsMixer server"" program=""{app}\{#AppExe}"""; Flags: runhidden; RunOnceId: "RemoveFirewallRule"

[Code]
var
  LegacyInstallDir: String;
  MigrateLegacyServiceConfig: Boolean;

function RunChecked(const Filename, Parameters: String): Boolean;
var
  ExitCode: Integer;
begin
  Result := Exec(Filename, Parameters, '', SW_HIDE, ewWaitUntilTerminated, ExitCode);
  if Result then Result := ExitCode = 0;
end;

function CheckInstalledVersion(RootKey: Integer): String;
var
  InstalledVersion: String;
  Installed, Incoming: Int64;
begin
  Result := '';
  // This key follows the stable AppId above, including before the product rename.
  if RegQueryStringValue(RootKey,
    'Software\Microsoft\Windows\CurrentVersion\Uninstall\{A42F9674-2894-41BA-8BA6-729771736A80}_is1',
    'DisplayVersion', InstalledVersion) then
  begin
    if StrToVersion(InstalledVersion, Installed) and StrToVersion('{#AppVersion}', Incoming) then
      if ComparePackedVersion(Installed, Incoming) > 0 then
        Result := 'EarsMixer ' + InstalledVersion + ' is already installed. This installer contains ' +
          '{#AppVersion}. Use the same version or a newer installer to update EarsMixer.';
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Wrapper: String;
begin
  Result := CheckInstalledVersion(HKLM64);
  if Result = '' then Result := CheckInstalledVersion(HKLM32);
  if Result <> '' then Exit;
  // Reset on each attempt in case the user retries preparation.
  LegacyInstallDir := '';
  MigrateLegacyServiceConfig := False;
  if RegKeyExists(HKLM, 'SYSTEM\CurrentControlSet\Services\EarsMixer') then
  begin
    if not RegQueryStringValue(HKLM, 'SYSTEM\CurrentControlSet\Services\EarsMixer', 'ImagePath', Wrapper) then
    begin
      Result := 'Cannot locate the existing EarsMixer service. Check Windows Services before upgrading.';
      Exit;
    end;
    StringChangeEx(Wrapper, '"', '', True);
    LegacyInstallDir := ExtractFileDir(Wrapper);
    MigrateLegacyServiceConfig := (CompareText(LegacyInstallDir, ExpandConstant('{app}')) <> 0) and
      not FileExists(ExpandConstant('{app}\EarsMixerService.xml'));
  end;
  // Use this release's helper, including when the old wrapper/config is missing.
  // It waits for shutdown and succeeds if the service is already stopped/absent.
  ExtractTemporaryFile('EarsMixerTray.exe');
  if not RunChecked(ExpandConstant('{tmp}\EarsMixerTray.exe'), '--prepare-update') then
    Result := 'Cannot close the EarsMixer tray or stop its service. Close the tray and stop the service in Windows Services, then try again.';
end;

// Copy legacy settings once, without overwriting settings at the new location.
// Keep the old files intact so they can be recovered if migration fails.
procedure CopyTree(const Source, Destination: String);
var
  FindRec: TFindRec;
  FromPath, ToPath: String;
begin
  if not DirExists(Source) then Exit;
  if not ForceDirectories(Destination) then
    RaiseException('Cannot create settings directory: ' + Destination);
  if FindFirst(Source + '\*', FindRec) then
  begin
    try
      repeat
        if (FindRec.Name <> '.') and (FindRec.Name <> '..') then
        begin
          FromPath := Source + '\' + FindRec.Name;
          ToPath := Destination + '\' + FindRec.Name;
          if FindRec.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
            CopyTree(FromPath, ToPath)
          else if not FileExists(ToPath) then
            if not CopyFile(FromPath, ToPath, False) then
              RaiseException('Cannot migrate settings file: ' + FromPath);
        end;
      until not FindNext(FindRec);
    finally
      FindClose(FindRec);
    end;
  end;
end;

procedure CopySettings(const Source, Destination: String);
begin
  CopyTree(Source + '\config', Destination + '\config');
  CopyTree(Source + '\data', Destination + '\data');
  CopyTree(Source + '\logs', Destination + '\logs');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Home, Wrapper, Command, ServiceXML, ServiceXMLPath: String;
  LegacyXML: AnsiString;
begin
  if CurStep <> ssPostInstall then Exit;
  Home := ExpandConstant('{commonappdata}\EarsMixer');
  if not FileExists(Home + '\.earsmixer-migrated') then
  begin
    // Machine settings take precedence over legacy per-user settings.
    CopySettings(ExpandConstant('{commonappdata}\OSCWebMixer2'), Home);
    CopySettings(ExpandConstant('{localappdata}\OSCWebMixer2'), Home);
    CopySettings(ExpandConstant('{localappdata}\EarsMixer'), Home);
    if not SaveStringToFile(Home + '\.earsmixer-migrated', 'Legacy settings migration checked.', False) then
      RaiseException('Cannot save the migration marker.');
  end;
  // Retain custom options, including when upgrading in the legacy directory.
  ServiceXMLPath := ExpandConstant('{app}\EarsMixerService.xml');
  if MigrateLegacyServiceConfig and FileExists(LegacyInstallDir + '\EarsMixerService.xml') then
    ServiceXMLPath := LegacyInstallDir + '\EarsMixerService.xml';
  if not LoadStringFromFile(ServiceXMLPath, LegacyXML) then
    RaiseException('Cannot read the service configuration.');
  ServiceXML := String(LegacyXML);
  StringChangeEx(ServiceXML, 'OSCWebMixer2.exe', 'EarsMixer.exe', True);
  StringChangeEx(ServiceXML, '%ProgramData%\OSCWebMixer2', '%ProgramData%\EarsMixer', True);
  StringChangeEx(ServiceXML, ExpandConstant('{commonappdata}\OSCWebMixer2'), Home, True);
  StringChangeEx(ServiceXML, 'Ears Mixer', 'EarsMixer', True);
  // Earlier versions delayed the service for a couple of minutes after boot.
  StringChangeEx(ServiceXML, '<delayedAutoStart>true</delayedAutoStart>', '', True);
  if MigrateLegacyServiceConfig or (ServiceXML <> String(LegacyXML)) then
    if not SaveStringToFile(ExpandConstant('{app}\EarsMixerService.xml'), ServiceXML, False) then
      RaiseException('Cannot migrate the previous service configuration.');
  // This folder holds the desk settings, admin password and connection PIN, so
  // only administrators may change it. ProgramData lets every user create
  // files in new folders, so replace the inherited permissions: SYSTEM and
  // Administrators have full
  // control, LocalService (the service) can write runtime data without running
  // as SYSTEM, and other users can only read. Everything inside, including
  // files a user added before this version, is handed to Administrators and
  // set to inherit these permissions.
  Command := '"' + Home + '" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" ' +
    '"*S-1-5-19:(OI)(CI)M" "*S-1-5-32-545:(OI)(CI)RX" /Q';
  if not RunChecked(ExpandConstant('{sys}\icacls.exe'), Command) then
    RaiseException('Cannot set permissions on the EarsMixer settings folder.');
  if not RunChecked(ExpandConstant('{sys}\icacls.exe'), '"' + Home + '" /setowner "*S-1-5-32-544" /T /C /Q') then
    RaiseException('Cannot set the owner of the EarsMixer settings folder.');
  if not RunChecked(ExpandConstant('{sys}\icacls.exe'), '"' + Home + '\*" /reset /T /C /Q') then
    RaiseException('Cannot apply permissions inside the EarsMixer settings folder.');
  Wrapper := ExpandConstant('{app}\EarsMixerService.exe');
  if RegKeyExists(HKLM, 'SYSTEM\CurrentControlSet\Services\EarsMixer') then
  begin
    Command := 'config EarsMixer binPath= "\"' + Wrapper + '\"" start= auto displayname= "{#AppName}"';
    if not RunChecked(ExpandConstant('{sys}\sc.exe'), Command) then
      RaiseException('Cannot update the EarsMixer service configuration.');
  end
  else if not RunChecked(Wrapper, 'install') then
    RaiseException('Cannot install the EarsMixer service. See the logs in ' + Home + '\logs');
  if LegacyInstallDir <> '' then
    RunChecked(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="Ears Mixer server" program="' +
      LegacyInstallDir + '\OSCWebMixer2.exe"');
  Command := 'advfirewall firewall delete rule name="EarsMixer server" program="' + ExpandConstant('{app}\{#AppExe}') + '"';
  RunChecked(ExpandConstant('{sys}\netsh.exe'), Command);
  Command := 'advfirewall firewall add rule name="EarsMixer server" dir=in action=allow program="' +
    ExpandConstant('{app}\{#AppExe}') + '" enable=yes profile=private protocol=any remoteip=localsubnet';
  if not RunChecked(ExpandConstant('{sys}\netsh.exe'), Command) then
    RaiseException('Cannot configure the private-network EarsMixer firewall rule.');
  if not RunChecked(Wrapper, 'start') then
    RaiseException('The EarsMixer service could not start. See the logs in ' + Home + '\logs');
end;
