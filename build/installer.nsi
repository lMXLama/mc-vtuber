; MC VTuber – Windows installer (per user, no admin rights needed).
; Built by scripts/make-installer.js from dist/win-unpacked.
Unicode true
ManifestDPIAware true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APPNAME "MC VTuber"
!define EXE "MC VTuber.exe"
!define PUBLISHER "L_MX_"
!define UNINST "Uninstall MC VTuber.exe"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MCVTuber"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\MC VTuber"
InstallDirRegKey HKCU "Software\MC VTuber" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1031 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1031 "FileDescription" "${APPNAME} Setup"
VIAddVersionKey /LANG=1031 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1031 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1031 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1031 "LegalCopyright" "Basiert auf minecraft-vtuber von niam-n"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "MC VTuber installieren"
!define MUI_WELCOMEPAGE_TEXT "Dein Minecraft-Skin als VTuber-Modell mit Webcam-Tracking, als eigene Desktop-App.$\r$\n$\r$\nKein Node.js, kein npm, keine Konsole nötig.$\r$\n$\r$\nKlicke auf Weiter, um fortzufahren."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "MC VTuber jetzt starten"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

!macro CloseApp
  FindWindow $0 "Chrome_WidgetWin_1" "MC VTuber"
  StrCmp $0 0 +3
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "MC VTuber läuft gerade. Die App wird jetzt beendet." /SD IDOK IDOK +2
    Abort
  nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
  Sleep 600
!macroend

Section "MC VTuber" SecMain
  !insertmacro CloseApp
  SetOutPath "$INSTDIR"
  ; Remove the old app files first so nothing from a previous version is left behind.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRCDIR}\*.*"
  WriteUninstaller "$INSTDIR\${UNINST}"
  WriteRegStr HKCU "Software\MC VTuber" "InstallDir" "$INSTDIR"

  CreateShortcut "$DESKTOP\MC VTuber.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  CreateShortcut "$SMPROGRAMS\MC VTuber.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  WriteRegStr HKCU "${REGKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\${UNINST}"'
  WriteRegStr HKCU "${REGKEY}" "QuietUninstallString" '"$INSTDIR\${UNINST}" /S'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${REGKEY}" "EstimatedSize" "$0"

  ; Silent install = app update: start the new version again (unless it was installed on quit).
  IfSilent 0 done_run
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "--norun" $R1
    IfErrors 0 done_run
    Exec '"$INSTDIR\${EXE}"'
  done_run:
SectionEnd

Section "Uninstall"
  !insertmacro CloseApp
  Delete "$DESKTOP\MC VTuber.lnk"
  Delete "$SMPROGRAMS\MC VTuber.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${REGKEY}"
  DeleteRegKey HKCU "Software\MC VTuber"
  IfSilent done
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Auch deine Einstellungen, deinen Skin, die Gesichter und die heruntergeladenen Tracking-Modelle löschen?" IDNO done
    RMDir /r "$APPDATA\MC VTuber"
  done:
SectionEnd
