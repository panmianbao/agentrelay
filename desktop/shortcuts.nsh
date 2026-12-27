; Mark an intentional launch. A background probe of the bare executable
; must not cause a running tray instance to surface its dashboard.
!macro customInstall
  ${if} ${FileExists} "$newDesktopLink"
    CreateShortcut "$newDesktopLink" "$appExe" "--show-agentrelay" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}
  ${if} ${FileExists} "$newStartMenuLink"
    CreateShortcut "$newStartMenuLink" "$appExe" "--show-agentrelay" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
!macroend
