!include "MUI2.nsh"

Name "D3RX Astro Enhance"
OutFile "/app/applet/public/downloads/D3RX-Astro-Enhance-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\D3RX Astro Enhance"
RequestExecutionLevel user
Unicode true
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\D3RX Astro Enhance.exe"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "D3RX Astro Enhance" SecMain
  SetOutPath "$INSTDIR"
  File /r "/tmp/native-win/app-stage/*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\D3RX Astro Enhance"
  CreateShortcut "$SMPROGRAMS\D3RX Astro Enhance\D3RX Astro Enhance.lnk" "$INSTDIR\D3RX Astro Enhance.exe"
  CreateShortcut "$SMPROGRAMS\D3RX Astro Enhance\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\D3RX Astro Enhance.lnk" "$INSTDIR\D3RX Astro Enhance.exe"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\D3RXAstroEnhance" "DisplayName" "D3RX Astro Enhance"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\D3RXAstroEnhance" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\D3RXAstroEnhance" "Publisher" "D3RX"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\D3RXAstroEnhance" "DisplayVersion" "1.0.0"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\D3RX Astro Enhance.lnk"
  RMDir /r "$SMPROGRAMS\D3RX Astro Enhance"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\D3RXAstroEnhance"
SectionEnd
