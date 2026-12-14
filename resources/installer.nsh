; Project hooks for electron-builder's assisted NSIS installer.
;
; scripts/windows-directory-installer.mjs adapts electron-builder's templates so
; the app is extracted beside $INSTDIR and swapped in by rename; the macros that
; do it live in scripts/installer-directories.nsh, included below. This file
; keeps what is specific to this product: finding an existing installation
; again (including across the DSH Desktop -> DSH Desktop Pro rename), shortcut
; repair after that rename, and a silent-safe uninstall result check.
;
; Assisted NSIS shows an InstFiles list under the progress bar. electron-builder
; silences it (`SetDetailsPrint none`); the adapter turns printing back on and
; customHeader keeps the list open. Silent installs (`/S`) never show a dialog:
; every MessageBox here carries an /SD default.
!include LogicLib.nsh
; Defining customCheckAppRunning causes allowOnlyOneInstallerInstance.nsh to
; skip these two declarations, which _CHECK_APP_RUNNING still relies on as our
; fallback path.
!include "getProcessInfo.nsh"
Var pid

; A nonempty recovered path identifies an existing installation in the selected
; install context. The assisted installer template checks it before adding
; APP_FILENAME to an unchanged directory; an explicit directory choice still
; keeps electron-builder's normal "selected parent\product name" behaviour.
; Convert a local or UNC path into its Windows extended-length form so long
; trees (> MAX_PATH) and UNC shares (`\\server\share` -> `\\?\UNC\server\share`)
; both work reliably with RMDir.
!macro dshToExtendedPath INPUT OUTPUT
  Push $0
  StrCpy $0 "${INPUT}" 4
  ${If} $0 == "\\?\"
    StrCpy ${OUTPUT} "${INPUT}"
  ${Else}
    StrCpy $0 "${INPUT}" 2
    ${If} $0 == "\\"
      StrCpy $0 "${INPUT}" "" 2
      StrCpy ${OUTPUT} "\\?\UNC\$0"
    ${Else}
      StrCpy ${OUTPUT} "\\?\${INPUT}"
    ${EndIf}
  ${EndIf}
  Pop $0
!macroend

!ifndef BUILD_UNINSTALLER
Var /GLOBAL dshRecoveredInstallDir
Var /GLOBAL dshOriginalInstallDir
Var /GLOBAL dshExplicitInstallDir
; The mode page can switch registry context after customInit. Preserve both
; sides and select from them again immediately before normalization/uninstall.
Var /GLOBAL dshPerUserRecoveredInstallDir
Var /GLOBAL dshPerMachineRecoveredInstallDir
Var /GLOBAL dshPerUserOriginalInstallDir
Var /GLOBAL dshPerMachineOriginalInstallDir
; One-shot product-name migration. Unlike an ordinary reinstall, this must
; leave the user with a shortcut carrying the new name, and with no shortcut
; under the old name: a same-directory upgrade no longer runs the previous
; uninstaller, which is what used to delete it.
Var /GLOBAL dshRenamedUpgrade
; Job Object handle owning the silent-upgrade status window process. Closing it
; (or exiting the installer) terminates the window reliably.
Var /GLOBAL dshRestartStatusJob
; Theme ("dark" | "light" | "auto") captured in the initiating desktop user's
; MediumIL context during customInit, then copied across UAC_RunElevated.
Var /GLOBAL dshUserTheme

!macro dshEnsureHelperDll
  InitPluginsDir
  ${IfNot} ${FileExists} "$PLUGINSDIR\dsh-installer-helper.dll"
    File /oname=$PLUGINSDIR\dsh-installer-helper.dll "${DSH_INSTALLER_HELPER_DLL}"
  ${EndIf}
!macroend

!macro dshEnsureStatusExe
  InitPluginsDir
  ${IfNot} ${FileExists} "$PLUGINSDIR\dsh-restart-status.exe"
    File /oname=$PLUGINSDIR\dsh-restart-status.exe "${DSH_RESTART_STATUS_EXE}"
  ${EndIf}
!macroend

; Notify the waiting desktop client once staging has succeeded and the
; installer is about to enter CHECK_APP_RUNNING and swap directories. Keeping
; this after dshStageApplication lets the client recover its local runtime if
; extraction or target validation fails.
!macro dshSignalInstallerReady
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
    Push $0
    ${If} ${Errors}
      StrCpy $0 1
    ${Else}
      StrCpy $0 0
    ${EndIf}
    Push $1
    Push $3
    Push $6
    Push $7
    !insertmacro dshEnsureHelperDll
    StrCpy $3 "$PLUGINSDIR\dsh-installer-helper.dll"
    StrCpy $6 0
    System::Call 'kernel32::LoadLibraryW(w r3) p.r6'
    ${If} $6 != 0
    ${AndIf} $6 != "error"
      StrCpy $7 0
      System::Call 'kernel32::GetProcAddress(p r6, m "InstallerSignalReady") p.r7'
      ${If} $7 != 0
      ${AndIf} $7 != "error"
        StrCpy $1 -1
        System::Call '::$7() i.r1 ?c'
        ${If} $1 == -1
          DetailPrint "Warning: failed to create installer ready marker file"
        ${EndIf}
      ${EndIf}
      System::Call 'kernel32::FreeLibrary(p r6)'
    ${EndIf}
    Pop $7
    Pop $6
    Pop $3
    Pop $1
    ${If} $0 == 1
      SetErrors
    ${Else}
      ClearErrors
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend

!macro dshShowRestartBanner
  ${If} $dshRestartStatusJob == ""
  ${OrIf} $dshRestartStatusJob == "0"
  ${OrIf} $dshRestartStatusJob == "error"
    Push $0
    ${If} ${Errors}
      StrCpy $0 1
    ${Else}
      StrCpy $0 0
    ${EndIf}
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    !insertmacro dshEnsureHelperDll
    !insertmacro dshEnsureStatusExe
    ${If} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_GetGlobalVar $dshUserTheme
    ${EndIf}
    StrCpy $8 $dshUserTheme
    ${If} $8 == ""
      StrCpy $8 "auto"
    ${EndIf}
    ${If} $LANGUAGE == 2052
    ${OrIf} $LANGUAGE == 4100
      StrCpy $2 "正在安装更新，更新完成后将自动重启应用。"
    ${ElseIf} $LANGUAGE == 1028
    ${OrIf} $LANGUAGE == 3076
    ${OrIf} $LANGUAGE == 5124
      StrCpy $2 "正在安裝更新，更新完成後將自動重新啟動應用程式。"
    ${Else}
      StrCpy $2 "Installing update. The app will restart automatically once finished."
    ${EndIf}
    StrCpy $1 0
    StrCpy $3 "$PLUGINSDIR\dsh-installer-helper.dll"
    StrCpy $4 "$PLUGINSDIR\dsh-restart-status.exe"
    StrCpy $5 "$EXEPATH"
    StrCpy $6 0
    System::Call 'kernel32::LoadLibraryW(w r3) p.r6'
    ${If} $6 != 0
    ${AndIf} $6 != "error"
      StrCpy $7 0
      System::Call 'kernel32::GetProcAddress(p r6, m "InstallerStartStatusApp") p.r7'
      ${If} $7 != 0
      ${AndIf} $7 != "error"
        System::Call '::$7(w r4, w r5, i $LANGUAGE, w r8, w r2) p.r1 ?c'
      ${EndIf}
      System::Call 'kernel32::FreeLibrary(p r6)'
    ${EndIf}
    ${If} $1 != ""
    ${AndIf} $1 != "0"
    ${AndIf} $1 != "error"
      StrCpy $dshRestartStatusJob $1
    ${EndIf}
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    ${If} $0 == 1
      SetErrors
    ${Else}
      ClearErrors
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend

!macro dshCloseRestartBanner
  ${If} $dshRestartStatusJob != ""
  ${AndIf} $dshRestartStatusJob != "0"
  ${AndIf} $dshRestartStatusJob != "error"
    Push $0
    ${If} ${Errors}
      StrCpy $0 1
    ${Else}
      StrCpy $0 0
    ${EndIf}
    Push $1
    Push $3
    Push $6
    Push $7
    StrCpy $1 0
    StrCpy $3 "$PLUGINSDIR\dsh-installer-helper.dll"
    StrCpy $6 0
    ${If} ${FileExists} "$3"
      System::Call 'kernel32::LoadLibraryW(w r3) p.r6'
    ${EndIf}
    ${If} $6 != 0
    ${AndIf} $6 != "error"
      StrCpy $7 0
      System::Call 'kernel32::GetProcAddress(p r6, m "InstallerStopStatusApp") p.r7'
      ${If} $7 != 0
      ${AndIf} $7 != "error"
        System::Call '::$7(p $dshRestartStatusJob) ?c'
        StrCpy $1 1
      ${EndIf}
      System::Call 'kernel32::FreeLibrary(p r6)'
    ${EndIf}
    ${If} $1 != 1
      System::Call 'kernel32::CloseHandle(p $dshRestartStatusJob)'
    ${EndIf}
    StrCpy $dshRestartStatusJob ""
    Pop $7
    Pop $6
    Pop $3
    Pop $1
    ${If} $0 == 1
      SetErrors
    ${Else}
      ClearErrors
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend
!endif

!include "${__FILEDIR__}\..\scripts\installer-directories.nsh"

; Refresh the selected old/original pair after the install-mode page may have
; called setInstallModePerUser or setInstallModePerAllUsers again.
!macro dshRefreshSelectedInstallContext
  ${If} $installMode == "CurrentUser"
    StrCpy $dshRecoveredInstallDir $dshPerUserRecoveredInstallDir
    StrCpy $dshOriginalInstallDir $dshPerUserOriginalInstallDir
  ${Else}
    StrCpy $dshRecoveredInstallDir $dshPerMachineRecoveredInstallDir
    StrCpy $dshOriginalInstallDir $dshPerMachineOriginalInstallDir
  ${EndIf}
!macroend

; Restore only a target that still represents the selected installation's
; recovered path or the original registry value. Explicit /D= and a directory
; the user actually changed remain authoritative.
!macro dshRestoreUnchangedInstallTarget
  !insertmacro dshRefreshSelectedInstallContext
  ${If} $dshRecoveredInstallDir != ""
    ${If} $INSTDIR == $dshRecoveredInstallDir
    ${OrIf} $INSTDIR == $dshOriginalInstallDir
      ${If} $dshExplicitInstallDir != ""
        StrCpy $INSTDIR $dshExplicitInstallDir
      ${Else}
        StrCpy $INSTDIR $dshRecoveredInstallDir
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Accept a directory only when it is an existing absolute drive/UNC path.
; A value such as `D:ITdsh-desktop` is drive-relative, not absolute.
; Stack: candidate -> "true" | "false".
!ifndef BUILD_UNINSTALLER
Function dshIsUsableInstallDir
  Exch $R6
  Push $R7
  Push $R8
  StrCpy $R7 "false"

  StrCpy $R8 $R6 2
  StrCmp $R8 "\\" dsh_dir_absolute
  StrCpy $R8 $R6 1 1
  StrCmp $R8 ":" 0 dsh_dir_done
  StrCpy $R8 $R6 1 2
  StrCmp $R8 "\" 0 dsh_dir_done

  dsh_dir_absolute:
    ${If} ${FileExists} "$R6\*.*"
      StrCpy $R7 "true"
    ${EndIf}

  dsh_dir_done:
    StrCpy $R6 $R7
    Pop $R8
    Pop $R7
    Exch $R6
FunctionEnd
!endif

; Resolve one registry root without using the current $INSTDIR as evidence.
; Prefer the registered uninstaller's parent, then Add/Remove Programs'
; InstallLocation, then the primary electron-builder InstallLocation.
!macro dshRecoverInstallDir ROOT_KEY OUT_VAR
  StrCpy ${OUT_VAR} ""
  ReadRegStr $R6 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY}" UninstallString
  !ifdef UNINSTALL_REGISTRY_KEY_2
    ${If} $R6 == ""
      ReadRegStr $R6 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    ${EndIf}
  !endif
  ${If} $R6 != ""
    Push $R6
    Call GetInQuotes
    Pop $R6
    ${If} ${FileExists} "$R6"
      Push $R6
      Call GetFileParent
      Pop ${OUT_VAR}
    ${EndIf}
  ${EndIf}

  ${If} ${OUT_VAR} == ""
    ReadRegStr $R6 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY}" InstallLocation
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${If} $R6 == ""
        ReadRegStr $R6 ${ROOT_KEY} "${UNINSTALL_REGISTRY_KEY_2}" InstallLocation
      ${EndIf}
    !endif
    Push $R6
    Call dshIsUsableInstallDir
    Pop $R7
    ${If} $R7 == "true"
      StrCpy ${OUT_VAR} $R6
    ${EndIf}
  ${EndIf}

  ${If} ${OUT_VAR} == ""
    ReadRegStr $R6 ${ROOT_KEY} "${INSTALL_REGISTRY_KEY}" InstallLocation
    Push $R6
    Call dshIsUsableInstallDir
    Pop $R7
    ${If} $R7 == "true"
      StrCpy ${OUT_VAR} $R6
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  Push $R0
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9

  StrCpy $dshRecoveredInstallDir ""
  StrCpy $dshOriginalInstallDir ""
  StrCpy $dshExplicitInstallDir ""
  StrCpy $dshPerUserRecoveredInstallDir ""
  StrCpy $dshPerMachineRecoveredInstallDir ""
  StrCpy $dshUserTheme "auto"
  ClearErrors
  ReadRegDWORD $R6 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
  ${IfNot} ${Errors}
    ${If} $R6 == 0
      StrCpy $dshUserTheme "dark"
    ${Else}
      StrCpy $dshUserTheme "light"
    ${EndIf}
  ${EndIf}
  ClearErrors
  ReadRegStr $dshPerUserOriginalInstallDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $dshPerMachineOriginalInstallDir HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCpy $dshRenamedUpgrade "false"

  ReadRegStr $R6 HKCU "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${If} $R6 != ""
  ${AndIf} $R6 != "${SHORTCUT_NAME}"
    StrCpy $dshRenamedUpgrade "true"
  ${EndIf}
  ReadRegStr $R6 HKLM "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${If} $R6 != ""
  ${AndIf} $R6 != "${SHORTCUT_NAME}"
    StrCpy $dshRenamedUpgrade "true"
  ${EndIf}

  !insertmacro dshRecoverInstallDir HKCU $dshPerUserRecoveredInstallDir
  !insertmacro dshRecoverInstallDir HKLM $dshPerMachineRecoveredInstallDir
  ${If} $dshPerUserRecoveredInstallDir != ""
    StrCpy $perUserInstallationFolder $dshPerUserRecoveredInstallDir
  ${EndIf}
  ${If} $dshPerMachineRecoveredInstallDir != ""
    StrCpy $perMachineInstallationFolder $dshPerMachineRecoveredInstallDir
  ${EndIf}

  !insertmacro dshRefreshSelectedInstallContext
  ${If} $dshRecoveredInstallDir != ""
    ; initMultiUser has already applied /D=. Only replace its initial registry
    ; value when no explicit command-line target was supplied.
    !insertmacro GetDParameter $R0
    StrCpy $dshExplicitInstallDir $R0
    ${If} $R0 == ""
      StrCpy $INSTDIR $dshRecoveredInstallDir
    ${EndIf}
  ${EndIf}

  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R0
!macroend

; electron-builder reports a failed legacy uninstall through a MessageBox that
; carries no /SD default (handleUninstallResult in include/installUtil.nsh), so a
; silent install shows a dialog nobody can answer and waits forever — a
; 45-minute job timeout on CI, a hung installer for any scripted upgrade. Keep
; the interactive wording, never block when silent, and report the exit code in
; the details list.
;
; Only an upgrade into a different directory or install scope still runs the
; previous uninstaller; a same-directory upgrade is a directory swap. The new
; tree is already staged by then, so failing here removes it and leaves the
; previous installation exactly as it was.
;
; Both variants are defined because handleUninstallResult is called once per
; registry root: SHELL_CONTEXT always, plus HKEY_CURRENT_USER when an all-users
; install cleans up a per-user one.
!macro dshUninstallResultCheck
  ${If} ${Errors}
    DetailPrint "Uninstall was not successful. Not able to launch uninstaller!"
  ${ElseIf} $R0 != 0
    DetailPrint "旧版本卸载失败（退出码 $R0）/ Previous version's uninstaller failed (exit code $R0)"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
    Call dshCleanupDirectories
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheck
  !insertmacro dshUninstallResultCheck
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro dshUninstallResultCheck
!macroend

; Remove this version's own files without the atomic-rename detour.
;
; This uninstaller runs on its own (Add/Remove Programs) and, with `--updated`,
; when a later version is installed into a different directory. electron-builder's
; `--updated` removal renames every entry into $PLUGINSDIR\old-install first and
; aborts the whole uninstall when any entry will not move; that rename step is
; what fails in https://github.com/bruc3van/dsh-desktop-pro/issues/11 although
; nothing in the directory is locked. Remove the directory directly in both
; cases. The `\\?\` prefix reaches runtime files deeper than MAX_PATH.
!macro customRemoveFiles
  DetailPrint "Removing $INSTDIR"
  ; Move out of $INSTDIR so it can be removed.
  SetOutPath $TEMP
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  !insertmacro dshToExtendedPath "$INSTDIR" $R9
  StrCpy $R5 0
  StrCpy $R8 0
  ${Do}
    ClearErrors
    RMDir /r "$R9"
    StrCpy $R8 0
    FindFirst $R6 $R7 "$INSTDIR\*.*"
    ${DoWhile} $R7 != ""
      ${If} $R7 != "."
      ${AndIf} $R7 != ".."
      ${AndIf} $R7 != "${UNINSTALL_FILENAME}"
        StrCpy $R8 1
        ${ExitDo}
      ${EndIf}
      FindNext $R6 $R7
    ${Loop}
    FindClose $R6
    ${If} $R8 == 0
      ${ExitDo}
    ${EndIf}
    IntOp $R5 $R5 + 1
    ${If} $R5 >= 10
      ${ExitDo}
    ${EndIf}
    Sleep 250
  ${Loop}
  ${If} $R8 != 0
    DetailPrint "Failed to remove all files from $INSTDIR"
    Pop $R9
    Pop $R8
    Pop $R7
    Pop $R6
    Pop $R5
    SetErrorLevel 2
    Quit
  ${EndIf}
  ClearErrors
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
!macroend

; multiUserUi reloads InstallLocation when its mode page is left. Correct an
; unchanged broken value before the following directory page becomes visible.
!macro customInstallModeLeave
  !ifndef BUILD_UNINSTALLER
    !insertmacro dshRestoreUnchangedInstallTarget
  !endif
!macroend

; During an in-app update (--updated), poll the install directory tree so the
; outgoing Electron process and any bundled helper processes can exit cleanly
; instead of being force-killed while releasing handles. Fall back to
; electron-builder's default check if processes remain after 10 s, if the helper
; cannot confirm absence, or during manual installs/uninstalls.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    Push $0
    Push $1
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $R1
    Push $R2
    ${If} ${Errors}
      StrCpy $1 1
    ${Else}
      StrCpy $1 0
    ${EndIf}
    StrCpy $R2 0
    ${If} ${isUpdated}
      !insertmacro dshEnsureHelperDll
      StrCpy $3 "$PLUGINSDIR\dsh-installer-helper.dll"
      StrCpy $4 0
      System::Call 'kernel32::LoadLibraryW(w r3) p.r4'
      ${If} $4 != 0
      ${AndIf} $4 != "error"
        StrCpy $5 0
        System::Call 'kernel32::GetProcAddress(p r4, m "InstallerFindProcess") p.r5'
        ${If} $5 != 0
        ${AndIf} $5 != "error"
          StrCpy $6 "$INSTDIR"
          StrCpy $7 "${APP_EXECUTABLE_FILENAME}"
          StrCpy $R1 0
          ${Do}
            StrCpy $0 -1
            System::Call '::$5(w r6, w r7) i.r0 ?c'
            ${If} $0 == 1
              StrCpy $R2 1
              ${ExitDo}
            ${EndIf}
            ${If} $0 != 0
              ${ExitDo}
            ${EndIf}
            IntOp $R1 $R1 + 1
            ${If} $R1 >= 40
              ${ExitDo}
            ${EndIf}
            Sleep 250
          ${Loop}
        ${EndIf}
        System::Call 'kernel32::FreeLibrary(p r4)'
      ${EndIf}
    ${EndIf}
    ${If} $1 == 1
      SetErrors
    ${Else}
      ClearErrors
    ${EndIf}
    ${If} $R2 != 1
      Pop $R2
      Pop $R1
      Pop $7
      Pop $6
      Pop $5
      Pop $4
      Pop $3
      Pop $1
      Pop $0
      !insertmacro IS_POWERSHELL_AVAILABLE
      !insertmacro _CHECK_APP_RUNNING
    ${Else}
      Pop $R2
      Pop $R1
      Pop $7
      Pop $6
      Pop $5
      Pop $4
      Pop $3
      Pop $1
      Pop $0
    ${EndIf}
  !else
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  !endif
!macroend

; Called only when the install section starts (after the user clicks Install,
; and in silent installs). Do not repair persistent state merely by opening and
; then cancelling the wizard.
!macro customPrepareUpgrade
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
  ${AndIf} ${isForceRun}
    !insertmacro dshShowRestartBanner
  ${EndIf}
  ; Silent all-users upgrades can call setInstallModePerAllUsers again after
  ; customInit. Restore that unchanged registry value before $appExe/SetOutPath
  ; capture $INSTDIR, while preserving an explicit /D= target.
  !insertmacro dshRestoreUnchangedInstallTarget
  ${If} $dshRecoveredInstallDir != ""
    ; Both the same-directory check and, for a different directory, the legacy
    ; uninstaller read this key. Repair it so they agree on the same absolute
    ; directory as `_?=$installationDir`.
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation "$dshRecoveredInstallDir"
  ${EndIf}
  ${If} $installMode == "all"
  ${AndIf} $dshPerUserRecoveredInstallDir != ""
    WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$dshPerUserRecoveredInstallDir"
  ${EndIf}
!macroend

; Runs after registration and electron-builder's shortcut handling.
!macro customInstall
  ; The new tree is in place and registered; the backup can go.
  !insertmacro dshFinishDirectories
  ; Only a product-name migration gets this repair; ordinary reinstall/update
  ; shortcut preferences remain untouched.
  ${If} $dshRenamedUpgrade == "true"
    ; The old-name shortcuts point into the replaced directory at an executable
    ; that no longer exists. The previous uninstaller used to delete them.
    ${If} $oldDesktopLink != $newDesktopLink
    ${AndIf} ${FileExists} "$oldDesktopLink"
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
    ${EndIf}
    ${If} $oldStartMenuLink != $newStartMenuLink
    ${AndIf} ${FileExists} "$oldStartMenuLink"
      WinShell::UninstShortcut "$oldStartMenuLink"
      Delete "$oldStartMenuLink"
    ${EndIf}
    ${IfNot} ${isNoDesktopShortcut}
    ${AndIfNot} ${FileExists} "$newDesktopLink"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
    ClearErrors
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${EndIf}
  ; Close the silent-upgrade banner right before installSection launches the new app.
  !insertmacro dshCloseRestartBanner
!macroend

!macro customHeader
  ; Render at the system DPI instead of letting Windows bitmap-stretch the
  ; whole wizard (including its multi-resolution app icon) on scaled displays.
  ManifestDPIAware true
  ShowInstDetails show
  ShowUninstDetails show
!macroend
