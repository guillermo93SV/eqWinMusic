!macro NSIS_HOOK_POSTINSTALL
  ; Detect whether VB-Audio Virtual Cable driver is installed on this Windows PC.
  ClearErrors
  EnumRegValue $0 HKLM "SYSTEM\CurrentControlSet\Services\VBAudioVACWDM" 0
  IfErrors check_vb_audio_fallback vb_cable_installed

check_vb_audio_fallback:
  ClearErrors
  ReadRegStr $0 HKLM "SOFTWARE\VB-Audio\Cable" "Version"
  IfErrors vb_cable_missing vb_cable_installed

vb_cable_missing:
  MessageBox MB_YESNO|MB_ICONINFORMATION "eqWinMusic requiere VB-Audio Virtual Cable (gratuito y firmado por Microsoft) para procesar todo el audio del sistema en Windows 10/11.$\r$\n$\r$\nNo se detecto VB-Audio Virtual Cable en esta PC.$\r$\n$\r$\n¿Deseas abrir la pagina oficial de descarga ahora?$\r$\n(Tambien puedes instalarlo en terminal con: winget install VB-Audio.VirtualCable)" IDYES open_vbcable_url IDNO vb_cable_installed

open_vbcable_url:
  ExecShell "open" "https://vb-audio.com/Cable/"

vb_cable_installed:
!macroend
