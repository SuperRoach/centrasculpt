Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "${APP}\..\..\pliant-uninstall.nsh"

; Keep the per-user install and uninstall keys of the original one-click
; package. Existing Codex commands point at the helper beside the app.
!define PRODUCT "Pliant Connector"
!define GUID "acdad5e5-1519-5f9d-b07d-882c16325932"
!define INSTALL_KEY "Software\${GUID}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${GUID}"
!define UNINSTALLER "Uninstall ${PRODUCT}.exe"
!define MUI_ICON "${APP}\..\..\pliant.ico"
!define MUI_UNICON "${APP}\..\..\pliant.ico"

Name "${PRODUCT}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\pliant-connector"
RequestExecutionLevel user
SetCompressor /SOLID lzma
AllowSkipFiles off
VIProductVersion "${NUMERIC_VERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=1033 "CompanyName" "Pliant"
VIAddVersionKey /LANG=1033 "FileDescription" "${PRODUCT} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Pliant"

!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT}.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  SetRegView 64
  SetShellVarContext current
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Pliant Connector requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  ReadRegStr $0 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR "$0"
    IfFileExists "$INSTDIR\${PRODUCT}.exe" 0 checkEmpty
    IfFileExists "$INSTDIR\pliant-mcp.exe" 0 checkEmpty
    IfFileExists "$INSTDIR\resources\editor\index.html" 0 checkEmpty
    IfFileExists "$INSTDIR\${UNINSTALLER}" ready
  ${EndIf}
checkEmpty:
  IfFileExists "$INSTDIR\*.*" 0 ready
  MessageBox MB_OK|MB_ICONSTOP "Pliant Connector cannot verify the existing installation in $INSTDIR. Move that folder aside before installing." /SD IDOK
  Abort
ready:
FunctionEnd

; Check both binaries before changing either one. Never kill an assistant
; process, since it may be working in a project.
!macro RequireClosed file id
  IfFileExists "$INSTDIR\${file}" 0 unlocked_${id}
retry_${id}:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${file}", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p.r0'
  ${If} $0 == -1
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close Pliant Connector and any assistants using Pliant, then choose Retry." /SD IDCANCEL IDRETRY retry_${id}
    Abort
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r0)'
unlocked_${id}:
!macroend

; Never replace or remove a pre-existing shortcut created by the user.
!macro Shortcut folder key
  ${IfNot} ${FileExists} "${folder}\${PRODUCT}.lnk"
    ClearErrors
    CreateShortcut "${folder}\${PRODUCT}.lnk" "$INSTDIR\${PRODUCT}.exe"
    ${IfNot} ${Errors}
      WriteRegDWORD HKCU "${INSTALL_KEY}" "${key}" 1
    ${EndIf}
  ${EndIf}
!macroend

Section "Pliant Connector"
  !insertmacro RequireClosed "${PRODUCT}.exe" app
  !insertmacro RequireClosed "pliant-mcp.exe" helper
  SetOutPath "$INSTDIR"
  File /r "${APP}\*"
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  ; The Electron uninstaller recursively erased the entire installation.
  ; Retire only files known to ship in those packages.
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
  ${AndIf} ${FileExists} "$INSTDIR\LICENSE.electron.txt"
    ReadRegStr $0 HKCU "${INSTALL_KEY}" "ShortcutName"
    ${If} $0 == "${PRODUCT}"
      WriteRegDWORD HKCU "${INSTALL_KEY}" "StartShortcut" 1
      WriteRegDWORD HKCU "${INSTALL_KEY}" "DesktopShortcut" 1
    ${EndIf}
    !insertmacro RemoveLegacyLocales
    Delete "$INSTDIR\chrome_100_percent.pak"
    Delete "$INSTDIR\chrome_200_percent.pak"
    Delete "$INSTDIR\d3dcompiler_47.dll"
    Delete "$INSTDIR\dxcompiler.dll"
    Delete "$INSTDIR\electron_wer.dll"
    Delete "$INSTDIR\ffmpeg.dll"
    Delete "$INSTDIR\icudtl.dat"
    Delete "$INSTDIR\LICENSE.electron.txt"
    Delete "$INSTDIR\LICENSES.chromium.html"
    Delete "$INSTDIR\resources\app.asar"
    Delete "$INSTDIR\resources\default_app.asar"
    Delete "$INSTDIR\resources\elevate.exe"
    Delete "$INSTDIR\resources.pak"
    Delete "$INSTDIR\snapshot_blob.bin"
    Delete "$INSTDIR\v8_context_snapshot.bin"
    Delete "$INSTDIR\version"
    Delete "$INSTDIR\vk_swiftshader.dll"
    Delete "$INSTDIR\vk_swiftshader_icd.json"
    Delete "$INSTDIR\vulkan-1.dll"
  ${EndIf}

  WriteRegStr HKCU "${INSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${PRODUCT}.exe,0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Pliant"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  SetOutPath "$INSTDIR"
  !insertmacro Shortcut "$SMPROGRAMS" "StartShortcut"
  !insertmacro Shortcut "$DESKTOP" "DesktopShortcut"
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "This copy of Pliant Connector is not the current installation." /SD IDOK
    Abort
  ${EndIf}
  !insertmacro RequireClosed "${PRODUCT}.exe" app
  !insertmacro RequireClosed "pliant-mcp.exe" helper
  ReadRegDWORD $0 HKCU "${INSTALL_KEY}" "StartShortcut"
  ${If} $0 == 1
    Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  ${EndIf}
  ReadRegDWORD $0 HKCU "${INSTALL_KEY}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "$DESKTOP\${PRODUCT}.lnk"
  ${EndIf}
  Delete "$INSTDIR\${PRODUCT}.exe"
  Delete "$INSTDIR\pliant-mcp.exe"
  !insertmacro RemoveResources
  Delete "$INSTDIR\${UNINSTALLER}"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${INSTALL_KEY}"
SectionEnd
