!include "WordFunc.nsh"

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $2

  ; Check existing installed version in HKCU first, then HKLM
  StrCpy $0 ""
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenScale" "DisplayVersion"
  StrCmp $0 "" 0 _openscale_found_ver
  ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenScale" "DisplayVersion"
  StrCmp $0 "" 0 _openscale_found_ver
  ReadRegStr $0 HKLM "Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\OpenScale" "DisplayVersion"

_openscale_found_ver:
  StrCmp $0 "" _openscale_fresh_install

  ; Compare installed version ($0) vs installer version (${VERSION})
  ; WordFunc VersionCompare returns: 0 = equal, 1 = $0 > ${VERSION} (downgrade), 2 = $0 < ${VERSION} (upgrade)
  ${VersionCompare} "$0" "${VERSION}" $1

  IntCmp $1 0 _openscale_reinstall
  IntCmp $1 2 _openscale_upgrade

  ; Downgrade detected ($0 > ${VERSION})
  DetailPrint "OpenScale: Downgrade detected ($0 -> ${VERSION})"
  IfSilent _openscale_done_pre
  MessageBox MB_YESNO|MB_ICONEXCLAMATION \
    "OpenScale $0 ya esta instalado en este equipo (version mas reciente que ${VERSION}).$\r$\n$\r$\nDeseas continuar con la instalacion de una version anterior (downgrade)? Tus datos locales se conservaran." \
    IDYES _openscale_done_pre
  Abort

_openscale_upgrade:
  DetailPrint "OpenScale: Upgrade detected ($0 -> ${VERSION})"
  Goto _openscale_done_pre

_openscale_reinstall:
  DetailPrint "OpenScale: Reinstall / repair detected ($0 == ${VERSION})"
  Goto _openscale_done_pre

_openscale_fresh_install:
  DetailPrint "OpenScale: Fresh clean install (${VERSION})"

_openscale_done_pre:
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Record the installation transition in %LOCALAPPDATA%\org.openscale.desktop\install-manifest.json
  nsExec::ExecToLog '"$INSTDIR\openscale-desktop.exe" --record-install --source installer_nsis'
!macroend
