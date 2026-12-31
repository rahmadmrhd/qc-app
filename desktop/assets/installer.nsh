; Tambahan installer NSIS (electron-builder `nsis.include`).

; Pembaruan otomatis berjalan senyap (`quitAndInstall(true, true)`), jadi tanpa jendela ini layar kosong sampai aplikasi
; terbuka lagi. Teks netral: aplikasi bisa jalan lagi tersembunyi di tray, atau tidak jalan lagi (belum login).
!macro customInit
  ${if} ${Silent}
  ${andIf} ${isUpdated}
    Banner::show "Memasang pembaruan ${PRODUCT_NAME}, mohon tunggu..."
  ${endIf}
!macroend

; Saat pembaruan, electron-builder mempertahankan shortcut Start Menu dan Desktop lama. Windows dapat membelokkannya ke berkas versi
; lama yang baru dipindahkan ke `%TEMP%\...\old-install`, lalu installer menjalankan ulang aplikasi lewat shortcut itu:
; tidak terbuka, dan tetap tidak bisa dibuka dari Start Menu (kejadian nyata 2026-12-30). Tulis ulang sasarannya.
; Shortcut yang sudah dihapus pengguna tidak dibuat lagi.
!macro customInstall
  ${if} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
  ${if} ${FileExists} "$newDesktopLink"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}
  Banner::destroy
!macroend
