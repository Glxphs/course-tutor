; Inno Setup script for the Windows installer. Built by `npm run package:win`,
; which stages the app in build\app and passes the version as /DAppVersion=x.y.z.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{7B1E2C8A-4F3D-4C55-9A61-3E2B8D6F0C17}
AppName=Course Tutor
AppVersion={#AppVersion}
AppVerName=Course Tutor {#AppVersion}
AppPublisher=Course Tutor
AppPublisherURL=https://github.com/Glxphs/course-tutor
DefaultDirName={localappdata}\Programs\Course Tutor
DefaultGroupName=Course Tutor
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist-installer
OutputBaseFilename=CourseTutor-Setup-{#AppVersion}
SetupIconFile=app.ico
LicenseFile=..\LICENSE
UninstallDisplayIcon={app}\app.ico
UninstallDisplayName=Course Tutor
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; An upgrade replaces the program files. Your courses live in %LOCALAPPDATA%\Course Tutor and are kept.
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\node"

[Files]
Source: "..\build\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Course Tutor"; Filename: "{app}\Course Tutor.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\app.ico"; Comment: "Study your course materials with an AI tutor"
Name: "{autodesktop}\Course Tutor"; Filename: "{app}\Course Tutor.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\app.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\Course Tutor.cmd"; Description: "Start Course Tutor"; Flags: postinstall nowait skipifsilent shellexec
