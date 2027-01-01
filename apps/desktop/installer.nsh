; Up to 2.0.1 the app was called ShiOri. Windows takes a new name for another app, so the old one is
; removed first. The notes stay: they are kept under the identifier, which has not changed.
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R0 HKCU "Software\${MANUFACTURER}\ShiOri" ""
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    !insertmacro CheckIfAppIsRunning "$R0\shiori.exe" "ShiOri"
    ReadRegStr $R1 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ShiOri"
    ${If} $R1 != ""
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe" --tray'
    ${EndIf}
    ExecWait '"$R0\uninstall.exe" /S _?=$R0'
    ; Running from its own folder, it cannot delete itself.
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
    DeleteRegKey HKCU "Software\${MANUFACTURER}\ShiOri"
  ${EndIf}
!macroend
