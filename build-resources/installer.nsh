; Uninstalling the app also deletes the Forges it built, over half a gigabyte each, and the installer
; that the updater keeps. An update runs the uninstaller too, and keeps them. Settings, decks and saves
; stay. These folders are the user's own, also when the app was installed for all users.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    RMDir /r "$APPDATA\Socket Forge Game Night\forge-builds"
    RMDir /r "$LOCALAPPDATA\socket-forge.game-night.desktop-updater"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend

; Before this app there was Forge Game Night, up to 0.10.x: another app to Windows, so installing this one
; would leave both. This removes it. Its decks are in Forge's own folder, and its settings and saves in
; %APPDATA%\Game Night; both stay. It comes before the install section because versions before December
; 2026 were installed in the folder this app uses, and removing one afterwards would remove this app.
; test/oldApp.mjs sets these to a stand-in's.
!ifndef OLD_APP
  !define OLD_APP "e9a750d6-6dd0-5f66-8e35-187a72f879d6"
  !define OLD_APP_UPDATES "@game-nightdesktop-updater"
!endif
!define OLD_APP_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_APP}"

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !include WordFunc.nsh

    Section "-Remove the old app"
      ; A silent install over this app is an update of it: whoever kept both has already said so.
      ${if} ${Silent}
        ReadRegStr $R1 HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
        ReadRegStr $R2 HKLM "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
        ${if} "$R1$R2" != ""
          Return
        ${endIf}
      ${endIf}
      !insertmacro removeOldApp HKCU "/currentuser"
      !insertmacro removeOldApp HKLM "/allusers"
    SectionEnd
  !endif
!macroend

!macro removeOldApp ROOT MODE
  ReadRegStr $R1 ${ROOT} "${OLD_APP_UNINSTALL}" "UninstallString"
  ReadRegStr $R2 ${ROOT} "Software\${OLD_APP}" "InstallLocation"
  ${if} $R1 != ""
  ${andIf} $R2 != ""
  ${andIf} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION "The old version of this app, Forge Game Night, is installed. Remove it?$\r$\n$\r$\nYour decks, settings and saved games stay. If it is open, it will be closed." /SD IDYES IDYES`
    ; Its uninstaller runs from a copy, so it can remove its whole folder and this can wait for it.
    ${WordFind} $R1 '"' "+1" $R3
    InitPluginsDir
    CopyFiles /SILENT "$R3" "$PLUGINSDIR\remove-old-app.exe"
    ${if} "${ROOT}" == "HKLM"
    ${andIfNot} ${UAC_IsAdmin}
      ; Installed for all users, so Windows asks for permission.
      ExecShellWait "runas" "$PLUGINSDIR\remove-old-app.exe" "/S ${MODE} _?=$R2"
    ${else}
      ExecWait '"$PLUGINSDIR\remove-old-app.exe" /S ${MODE} _?=$R2'
    ${endIf}
    ; The installers its updater kept, over half a gigabyte.
    ReadRegStr $R1 ${ROOT} "${OLD_APP_UNINSTALL}" "UninstallString"
    ${if} $R1 == ""
      SetShellVarContext current
      RMDir /r "$LOCALAPPDATA\${OLD_APP_UPDATES}"
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endIf}
    ${endIf}
  ${endIf}
!macroend
