; Kairos Locker's additions to Tauri's NSIS installer (tauri.conf.json,
; bundle.windows.nsis.installerHooks). The uninstaller already runs as
; administrator (installMode perMachine).

!macro NSIS_HOOK_PREUNINSTALL
  ; Uninstalling leaves Kairos locked in unless the person asks to undo it, so
  ; it can't quietly take the protection away. Not asked during an update, and
  ; a silent uninstall (/S) keeps the lock-in.
  ${If} $UpdateMode <> 1
    ReadEnvStr $R0 ProgramData
    ${If} ${FileExists} "$R0\Kairos\locker-state.json"
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Kairos is locked into this computer's browsers.$\n$\nUndo that too? Choose No to keep Kairos locked in. You can install Kairos Locker again later to undo it.$\n$\nChrome, Edge and Brave remove Kairos and its settings when it's undone. To keep them, choose No and export them first (Kairos's settings, General, Backup)." /SD IDNO IDNO kairos_keep
      ExecWait '"$INSTDIR\kairos-locker.exe" remove --elevated' $R1
      ${If} $R1 <> 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "Kairos's lock-in couldn't be undone, so Kairos Locker wasn't uninstalled. Open Kairos Locker and choose Undo, then uninstall it." /SD IDOK
        Abort
      ${EndIf}
      kairos_keep:
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The state record is what undo needs, so it stays while Kairos is locked in.
  ${If} $UpdateMode <> 1
    ReadEnvStr $R0 ProgramData
    ${IfNot} ${FileExists} "$R0\Kairos\locker-state.json"
      Delete "$R0\Kairos\last-run.json"
      Delete "$R0\Kairos\changes.log"
      Delete "$R0\Kairos\lock"
      RMDir "$R0\Kairos"
    ${EndIf}
  ${EndIf}
!macroend
