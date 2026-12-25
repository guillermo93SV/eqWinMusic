!macro NSIS_HOOK_POSTINSTALL
  ; Detect whether VB-Audio Virtual Cable driver is installed on this Windows PC.
  ; NSIS runs as 32-bit on x64 Windows, so explicitly use 64-bit registry view & Sysnative.
  SetRegView 64

  ; 1. Primary check: VB-Audio Virtual Cable WDM/MME kernel service (VBAudioVACMME)
  ClearErrors
  ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\VBAudioVACMME" "ImagePath"
  IfErrors check_vb_service_wdm vb_cable_installed

check_vb_service_wdm:
  ; 2. Alternate service name used by some VB-Audio Cable revisions
  ClearErrors
  ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\VBAudioVACWDM" "ImagePath"
  IfErrors check_vb_driver_sysnative vb_cable_installed

check_vb_driver_sysnative:
  ; 3. Direct kernel driver binary check (Sysnative bypasses 32-bit WOW64 redirection)
  IfFileExists "$WINDIR\Sysnative\drivers\vbaudio_cable64_win7.sys" vb_cable_installed
  IfFileExists "$WINDIR\System32\drivers\vbaudio_cable64_win7.sys" vb_cable_installed
  IfFileExists "$WINDIR\Sysnative\drivers\vbaudio_cable_win7.sys" vb_cable_installed

  ; Not detected -> notify user clearly with 1-click official download option
  MessageBox MB_YESNO|MB_ICONINFORMATION "eqWinMusic requiere VB-Audio Virtual Cable (gratuito y firmado por Microsoft) para procesar todo el audio del sistema en Windows 10/11.$\r$\n$\r$\nNo se detecto VB-Audio Virtual Cable en esta PC.$\r$\n$\r$\nDeseas abrir la pagina oficial de descarga ahora?$\r$\n(Tambien puedes instalarlo en terminal con: winget install VB-Audio.VirtualCable)" IDYES open_vbcable_url IDNO vb_cable_installed

open_vbcable_url:
  ExecShell "open" "https://vb-audio.com/Cable/"

vb_cable_installed:
  SetRegView lastused
!macroend
