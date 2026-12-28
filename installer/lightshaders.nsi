; Lightshaders' installer: per user, no administrator. Made by tools/build_installer.py, which gives VERSION, STAGE (the files, ready),
; SIZE (of them, in kB), OUT, WEBVIEW (Microsoft's own installer for WebView2) and ART. docs/install.md says what it does; docs/product/phase-16.md why.
;
;   setup.exe                      with pages; Swedish on a Swedish Windows, otherwise English
;   setup.exe /S                   without questions. Starts Lightshaders again only if it ran
;   setup.exe /UNPACK=<folder>     only unpacks the files there: no shortcuts, nothing in the registry (for the checks and tests)
;   uninstall.exe /S               keeps the rooms
;   /LANG=1053 or /LANG=1033       the pages in Swedish or English, whatever Windows speaks (both programs; not what is asked before the first page)

Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
AllowSkipFiles off

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WordFunc.nsh
!include WinVer.nsh
!include x64.nsh

!define NAME "Lightshaders"
!define PUBLISHER "Goose812"
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lightshaders"
!define RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define APPROVED "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Lightshaders"
SetFont "Segoe UI" 9
BrandingText "${NAME} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIFileVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${NAME}"
VIAddVersionKey /LANG=1033 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright (C) 2026 ${PUBLISHER}. GNU GPL, version 3 or later"
VIAddVersionKey /LANG=1033 "FileDescription" "${NAME} setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"

Var Ran             ; what --setup-stop answered: 10 with a window, 11 only by the clock
Var AllOut          ; "yes": every old part has been moved out, so what stands in the folder was put there now
Var Told            ; "yes": the user has been told why it failed
Var Data            ; the folder with the rooms
Var DeleteData      ; "yes": the user wants them deleted

!define MUI_ICON "${STAGE}\..\icon.ico"
!define MUI_UNICON "${STAGE}\..\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ART}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "$(welcome_title)"
!define MUI_WELCOMEPAGE_TEXT "$(welcome)"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE AskIfRunning
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_PRE FinishPre
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow
!define MUI_FINISHPAGE_TITLE "$(finish_title)"
!define MUI_FINISHPAGE_TEXT "$(finish)"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "$(finish_run)"
!define MUI_FINISHPAGE_RUN_FUNCTION StartIt
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(finish_desktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopIcon
!insertmacro MUI_PAGE_FINISH
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.Ask
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Swedish"

!macro Text ID EN SV
  LangString ${ID} ${LANG_ENGLISH} "${EN}"
  LangString ${ID} ${LANG_SWEDISH} "${SV}"
!macroend
!insertmacro Text welcome_title "Install Lightshaders ${VERSION}" "Installera Lightshaders ${VERSION}"
!insertmacro Text welcome "Lightshaders runs the lights in a room from this computer. It starts with a demo room, so you can try it without any lamps.$\r$\n$\r$\nIt is installed for you only, and needs no administrator. If you already have it, your rooms and effects are kept.$\r$\n$\r$\nPress Install to begin." "Lightshaders styr lamporna i ett rum från den här datorn. Det börjar med ett demorum, så du kan prova utan några lampor.$\r$\n$\r$\nDet installeras bara för dig, och du behöver inte vara administratör. Om du redan har det finns dina rum och effekter kvar.$\r$\n$\r$\nTryck på Installera för att börja."
!insertmacro Text finish_title "Lightshaders is installed" "Lightshaders är installerat"
!insertmacro Text finish "It is in the Start menu, and by the clock while it runs.$\r$\n$\r$\nThe first time it starts, Windows may ask whether Python may use the network. Python is what Lightshaders runs on. Press Allow if you want to use it from a phone, or have lamps on the network." "Det finns i Start-menyn, och vid klockan när det är igång.$\r$\n$\r$\nFörsta gången det startar kan Windows fråga om Python får använda nätverket. Python är det som Lightshaders körs med. Tillåt det om du vill styra från en telefon eller har lampor på nätverket."
!insertmacro Text finish_run "Start Lightshaders" "Starta Lightshaders"
!insertmacro Text finish_desktop "Put an icon on the desktop" "Lägg en ikon på skrivbordet"
!insertmacro Text ask_running "Lightshaders is running. It has to stop while it is updated, and the lights with it.$\r$\n$\r$\nSave what you are working on first. Then press OK." "Lightshaders är igång. Det måste stoppas medan det uppdateras, och då stoppas lamporna också.$\r$\n$\r$\nSpara det du arbetar med först. Tryck sedan på OK."
!insertmacro Text ask_older "A newer version (%1) is installed. Rooms that were saved with it may not open in ${VERSION}.$\r$\n$\r$\nInstall the older one anyway?" "En nyare version (%1) är installerad. Rum som är sparade med den kanske inte går att öppna i ${VERSION}.$\r$\n$\r$\nInstallera den äldre ändå?"
!insertmacro Text needs_windows "Lightshaders needs 64-bit Windows 10 or 11." "Lightshaders behöver 64-bitars Windows 10 eller 11."
!insertmacro Text no_room "Lightshaders needs %1 MB of free space on %2 while it is installed, and about half of it afterwards. Nothing was changed." "Lightshaders behöver %1 MB ledigt utrymme på %2 under installationen, och ungefär hälften efteråt. Inget har ändrats."
!insertmacro Text only_one "Lightshaders is already being installed or removed. Finish that first." "Lightshaders håller redan på att installeras eller tas bort. Gör klart det först."
!insertmacro Text unpacking "Unpacking the files…" "Packar upp filerna…"
!insertmacro Text stopping "Stopping Lightshaders…" "Stoppar Lightshaders…"
!insertmacro Text removing "Removing the files…" "Tar bort filerna…"
!insertmacro Text webview "Installing Microsoft Edge WebView2, which shows the window…" "Installerar Microsoft Edge WebView2, som visar fönstret…"
!insertmacro Text no_unpack "The files couldn’t be unpacked. Is the disk full? Nothing was changed." "Filerna kunde inte packas upp. Är disken full? Inget har ändrats."
!insertmacro Text in_use "Some of Lightshaders’ files are in use, so they couldn’t be replaced. What you had is still there.$\r$\n$\r$\nRestart the computer and try again." "Några av Lightshaders filer används, så de kunde inte bytas ut. Det du hade finns kvar.$\r$\n$\r$\nStarta om datorn och försök igen."
!insertmacro Text went_missing "Some of the new files disappeared while they were being installed. A virus scanner may have taken them. Nothing was changed. Look in its list of what it has stopped, and try again." "Några av de nya filerna försvann under installationen. Ett virusskydd kan ha tagit dem. Inget har ändrats. Titta i dess lista över vad det har stoppat, och försök igen."
!insertmacro Text un_in_use "Some of Lightshaders’ files are in use, so they couldn’t be removed.$\r$\n$\r$\nRestart the computer and try again." "Några av Lightshaders filer används, så de kunde inte tas bort.$\r$\n$\r$\nStarta om datorn och försök igen."
!insertmacro Text no_webview "Microsoft Edge WebView2 couldn’t be installed. Is the computer online? Lightshaders says what to do when you open it." "Microsoft Edge WebView2 kunde inte installeras. Är datorn ansluten till internet? Lightshaders säger vad du ska göra när du öppnar det."
!insertmacro Text un_running "Lightshaders is running. If you go on it stops, and the lights with it.$\r$\n$\r$\nSave what you are working on first." "Lightshaders är igång. Om du fortsätter stoppas det, och lamporna också.$\r$\n$\r$\nSpara det du arbetar med först."
!insertmacro Text un_data "Delete your rooms, effects and videos too?$\r$\n$\r$\nThey are in $Data. Deleting them can’t be undone. If you press No they are kept, and are there if you install Lightshaders again." "Vill du ta bort dina rum, effekter och videor också?$\r$\n$\r$\nDe finns i $Data. Det går inte att ångra. Om du trycker Nej behålls de, och finns där om du installerar Lightshaders igen."
!insertmacro Text un_data_left "Lightshaders is removed, but another program has some of your rooms’ files open, so not everything in $Data could be deleted.$\r$\n$\r$\nClose that program and delete the folder yourself." "Lightshaders är borttaget, men ett annat program har några av rummens filer öppna, så en del av $Data finns kvar.$\r$\n$\r$\nStäng det programmet och ta bort mappen själv."
!insertmacro Text type_room "Lightshaders project" "Lightshaders-projekt"
!insertmacro Text type_effect "Lightshaders effect" "Lightshaders-effekt"

; ---- small things

; Another program (a virus scanner, mostly) may hold a new file for a moment: tried for five seconds. Sets the error flag if it didn't go.
; Something that isn't there is nothing to move.
!macro MoveOne FROM TO
  StrCpy $R6 "${FROM}"
  StrCpy $R7 "${TO}"
  Call MoveOne
!macroend
Function MoveOne
  StrCpy $R5 0
  ClearErrors
  ${If} ${FileExists} "$R6"
    ${Do}
      ClearErrors
      Rename "$R6" "$R7"
      ${IfNot} ${Errors}
        ${ExitDo}
      ${EndIf}
      IntOp $R5 $R5 + 1
      ${If} $R5 > 20
        SetErrors
        ${ExitDo}
      ${EndIf}
      Sleep 250
    ${Loop}
  ${EndIf}
FunctionEnd

; Folders are removed by the app (app/src/setup.rs): NSIS's own RMDir /r goes through a link to another folder, and empties that.
!macro Remove FOLDER
  ${If} ${FileExists} "${FOLDER}"
    ExecWait '"$PLUGINSDIR\stop.exe" --setup-remove "${FOLDER}"'
  ${EndIf}
!macroend

; What the installer puts in the folder. Only these are ever moved or removed: anything else in it is somebody else's.
!macro EachPart DO
  !insertmacro ${DO} "Lightshaders.exe"
  !insertmacro ${DO} "program"
  !insertmacro ${DO} "python"
  !insertmacro ${DO} "licences"
!macroend

!macro MoveOut PART
  ${If} $R1 == ""
    !insertmacro MoveOne "$INSTDIR\${PART}" "$INSTDIR\.old\${PART}"
    ${If} ${Errors}
      StrCpy $R1 "failed"
    ${EndIf}
  ${EndIf}
!macroend
!macro MoveIn PART
  ${If} $R1 == ""
    !insertmacro MoveOne "$INSTDIR\.new\${PART}" "$INSTDIR\${PART}"
    ${IfNot} ${FileExists} "$INSTDIR\${PART}"             ; (taken away by somebody after it was unpacked)
      StrCpy $R1 "missing"
    ${ElseIf} ${Errors}
      StrCpy $R1 "failed"
    ${EndIf}
  ${EndIf}
!macroend
; (a part that never left must not be taken away)
!macro MoveBack PART
  ${If} ${FileExists} "$INSTDIR\.old\${PART}"
    ${If} ${FileExists} "$INSTDIR\${PART}"
      !insertmacro MoveOne "$INSTDIR\${PART}" "$INSTDIR\.new\${PART}"
    ${EndIf}
    !insertmacro MoveOne "$INSTDIR\.old\${PART}" "$INSTDIR\${PART}"
    ${If} ${Errors}
      StrCpy $R2 "failed"
    ${EndIf}
  ${ElseIf} $AllOut == "yes"
    !insertmacro MoveOne "$INSTDIR\${PART}" "$INSTDIR\.new\${PART}"
  ${EndIf}
!macroend
!macro IsThere FILE
  ${IfNot} ${FileExists} "$INSTDIR\.new\${FILE}"
    StrCpy $R1 "missing"
  ${EndIf}
!macroend

!macro HasWebView OUT
  ReadRegStr ${OUT} HKLM "${WEBVIEW_KEY}" "pv"          ; (a 32-bit program: Windows looks under WOW6432Node, where it is)
  ${If} ${OUT} == ""
  ${OrIf} ${OUT} == "0.0.0.0"
    ReadRegStr ${OUT} HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
  ${If} ${OUT} == "0.0.0.0"
    StrCpy ${OUT} ""
  ${EndIf}
!macroend

; Everything, to a folder. (A macro: the progress bar only counts what is in the section itself. The files are in the installer once.)
!macro Unpack TO
  SetOutPath "${TO}"
  File /r "${STAGE}\*"
  SetOutPath "$TEMP"                                     ; (never standing in a folder that is to be moved)
!macroend

; A program that runs can't be opened for writing
!macro IsRunning UN
Function ${UN}IsRunning                                  ; -> $R2: "" or "yes"
  StrCpy $R2 ""
  Push $R3
  ${If} ${FileExists} "$INSTDIR\Lightshaders.exe"
    ClearErrors
    FileOpen $R3 "$INSTDIR\Lightshaders.exe" a
    ${If} ${Errors}
      StrCpy $R2 "yes"
    ${Else}
      FileClose $R3
    ${EndIf}
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\python\python.exe"
    ClearErrors
    FileOpen $R3 "$INSTDIR\python\python.exe" a
    ${If} ${Errors}
      StrCpy $R2 "yes"
    ${Else}
      FileClose $R3
    ${EndIf}
  ${EndIf}
  ClearErrors
  Pop $R3
FunctionEnd
!macroend
!insertmacro IsRunning ""
!insertmacro IsRunning "un."

Function AskIfRunning
  Call IsRunning
  ${If} $R2 == "yes"
    MessageBox MB_OKCANCEL|MB_DEFBUTTON2|MB_ICONEXCLAMATION "$(ask_running)" IDOK +2
    Abort
  ${EndIf}
FunctionEnd

Function FinishPre                                       ; its window has come back over this page, and says it better
  ${If} $Ran == 10
    Abort
  ${EndIf}
FunctionEnd

Function FinishShow                                      ; an update has already started what ran
  ${If} $Ran >= 10
    SendMessage $mui.FinishPage.Run ${BM_SETCHECK} ${BST_UNCHECKED} 0
    ShowWindow $mui.FinishPage.Run ${SW_HIDE}
  ${EndIf}
FunctionEnd

Function StartIt
  Exec '"$INSTDIR\Lightshaders.exe"'
FunctionEnd

; The site installed from Edge or Chrome makes shortcuts called Lightshaders too. One that was there before is never written over, and
; which ones were made here is remembered, so that only those are removed.
!macro Shortcut FOLDER VALUE
  ReadRegStr $R0 HKCU "${UNINST}" "${VALUE}"
  ${If} $R0 == ""
    StrCpy $R0 "${FOLDER}\Lightshaders.lnk"
    ${If} ${FileExists} "$R0"
      StrCpy $R0 "${FOLDER}\Lightshaders (program).lnk"
    ${EndIf}
    WriteRegStr HKCU "${UNINST}" "${VALUE}" "$R0"
  ${EndIf}
  SetOutPath "$INSTDIR"                                  ; (where it starts)
  CreateShortcut "$R0" "$INSTDIR\Lightshaders.exe"
  SetOutPath "$TEMP"
!macroend
!macro ForgetShortcut VALUE
  ReadRegStr $R0 HKCU "${UNINST}" "${VALUE}"
  ${If} $R0 != ""
    Delete "$R0"
  ${EndIf}
!macroend

Function DesktopIcon
  !insertmacro Shortcut "$DESKTOP" "DesktopIcon"
FunctionEnd

!macro ChooseLanguage
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/LANG=" $R1
  ${IfNot} ${Errors}
    ${If} $R1 = ${LANG_SWEDISH}
    ${OrIf} $R1 = ${LANG_ENGLISH}
      StrCpy $LANGUAGE $R1
    ${EndIf}
  ${EndIf}
!macroend

; Always this folder: with /D=, or an uninstall.exe that was copied, a "program" of somebody else's could be taken for ours
!macro ItsFolder
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Lightshaders"
!macroend

; The files are there twice while they are unpacked: in TEMP and in the folder
!macro Room FOLDER
  ${GetRoot} "${FOLDER}" $R0
  ClearErrors
  ${DriveSpace} "$R0\" "/D=F /S=M" $R1
  ${IfNot} ${Errors}
    IntOp $R2 ${SIZE} / 480                              ; (kB to MB, and somewhat more than twice)
    ${If} $R1 < $R2
      ${WordReplace} "$(no_room)" "%1" "$R2" "+" $R3
      ${WordReplace} "$R3" "%2" "$R0" "+" $R3
      MessageBox MB_OK|MB_ICONSTOP "$R3" /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
!macroend

; Never two at once, of the installer and the uninstaller
!macro OnlyOne
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\Lightshaders-setup") p .r1 ?e'
  Pop $R0
  ${If} $R0 = 183                                        ; ERROR_ALREADY_EXISTS
    MessageBox MB_OK|MB_ICONINFORMATION "$(only_one)" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

Function .onInit
  !insertmacro ItsFolder
  !insertmacro ChooseLanguage
  ClearErrors
  ${GetOptions} $R0 "/UNPACK=" $R9
  ${IfNot} ${Errors}
    SetSilent silent
    ClearErrors
    !insertmacro Unpack "$R9"
    ${If} ${Errors}
      SetErrorLevel 2
    ${Else}
      SetErrorLevel 0
    ${EndIf}
    Quit
  ${EndIf}
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(needs_windows)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !insertmacro OnlyOne
  !insertmacro Room "$LOCALAPPDATA"
  !insertmacro Room "$TEMP"
  ReadRegStr $R0 HKCU "${UNINST}" "DisplayVersion"
  ${If} $R0 != ""
    ${VersionCompare} "$R0" "${VERSION}" $R1
    ${If} $R1 = 1
      ${WordReplace} "$(ask_older)" "%1" "$R0" "+" $R2
      MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONEXCLAMATION "$R2" /SD IDYES IDYES +2
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd

; ---- install

Section "Lightshaders"
  InitPluginsDir                                         ; (first: it sets what is printed back to everything)
  SetDetailsPrint both
  StrCpy $Ran 0
  ; Unpacked beside what is there, which goes on running until the new files are ready. A full disk changes nothing.
  DetailPrint "$(unpacking)"
  SetDetailsPrint listonly
  File "/oname=$PLUGINSDIR\stop.exe" "${STAGE}\Lightshaders.exe"
  StrCpy $AllOut ""
  StrCpy $Told ""

  ; .done: the last one got everything in, and .old is only what it couldn't throw away, perhaps half of it. Never to be put back.
  ${If} ${FileExists} "$INSTDIR\.done"
    !insertmacro Remove "$INSTDIR\.old"
    ${IfNot} ${FileExists} "$INSTDIR\.old"
      Delete "$INSTDIR\.done"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\.done"
      StrCpy $Told "yes"
      MessageBox MB_OK|MB_ICONSTOP "$(in_use)" /SD IDOK
      SetErrorLevel 4
      SetDetailsPrint both
      Abort "$(in_use)"
    ${EndIf}
  ${EndIf}
  ; Without it, .old is only there if an installation was cut off between the first and the last part: what was there before is whole in it.
  ${If} ${FileExists} "$INSTDIR\.old"
    ExecWait '"$PLUGINSDIR\stop.exe" --setup-stop "$INSTDIR"' $Ran
    CreateDirectory "$INSTDIR\.new"
    ReadRegStr $R0 HKCU "${UNINST}" "DisplayName"
    ${If} $R0 == ""
    ${AndIfNot} ${FileExists} "$INSTDIR\.old\Lightshaders.exe"
      StrCpy $AllOut "yes"                               ; (it was the first one: there was nothing before, so what got in goes)
    ${EndIf}
    StrCpy $R2 ""
    !insertmacro EachPart MoveBack
    StrCpy $AllOut ""
    ${If} $R2 != ""
      StrCpy $Told "yes"
      Call StartAgain
      MessageBox MB_OK|MB_ICONSTOP "$(in_use)" /SD IDOK
      SetErrorLevel 4
      SetDetailsPrint both
      Abort "$(in_use)"
    ${EndIf}
    RMDir "$INSTDIR\.old"
  ${EndIf}
  !insertmacro Remove "$INSTDIR\.new"
  !insertmacro Remove "$INSTDIR\.gone"

  !insertmacro Unpack "$INSTDIR\.new"                    ; (a file that can't be written ends it here: .onInstFailed)
  WriteUninstaller "$INSTDIR\.new\uninstall.exe"
  StrCpy $R1 ""
  !insertmacro IsThere "Lightshaders.exe"
  !insertmacro IsThere "program\lights.pyw"
  !insertmacro IsThere "program\server.py"
  !insertmacro IsThere "python\pythonw.exe"
  !insertmacro IsThere "licences"
  !insertmacro IsThere "uninstall.exe"

  ${If} $R1 == ""
    SetDetailsPrint both
    DetailPrint "$(stopping)"
    SetDetailsPrint listonly
    ClearErrors
    ExecWait '"$PLUGINSDIR\stop.exe" --setup-stop "$INSTDIR"' $R0
    ${If} ${Errors}
      StrCpy $R1 "missing"
    ${ElseIf} $R0 == 1
      StrCpy $R1 "failed"
    ${ElseIf} $R0 >= 10                                  ; (or as it was when a cut off one was put back)
      StrCpy $Ran $R0
    ${EndIf}
  ${EndIf}

  ; One by one out of the way, then the new ones in. If anything can't be moved, all of it goes back.
  ${If} $R1 == ""
    CreateDirectory "$INSTDIR\.old"
    !insertmacro EachPart MoveOut
    ${If} $R1 == ""
      StrCpy $AllOut "yes"
    ${EndIf}
    !insertmacro EachPart MoveIn
  ${EndIf}
  ${If} $R1 != ""
    !insertmacro EachPart MoveBack
    !insertmacro Remove "$INSTDIR\.new"
    RMDir "$INSTDIR\.old"                                ; (only if it is empty)
    RMDir "$INSTDIR"
    Call StartAgain
    StrCpy $Told "yes"
    StrCpy $R2 "$(in_use)"
    ${If} $R1 == "missing"
      StrCpy $R2 "$(went_missing)"
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "$R2" /SD IDOK      ; (above Lightshaders' own window, which comes back)
    SetErrorLevel 4
    SetDetailsPrint both
    Abort "$R2"
  ${EndIf}
  Delete "$INSTDIR\uninstall.exe"
  Rename "$INSTDIR\.new\uninstall.exe" "$INSTDIR\uninstall.exe"
  ClearErrors
  FileOpen $R0 "$INSTDIR\.done" w                        ; (from here on the new one is what is installed)
  ${IfNot} ${Errors}
    FileClose $R0
  ${EndIf}
  StrCpy $Told "yes"                                     ; (what fails after this can't say that nothing was changed: it is installed)
  !insertmacro MoveOne "$INSTDIR\.old" "$INSTDIR\.gone"
  !insertmacro Remove "$INSTDIR\.gone"
  !insertmacro Remove "$INSTDIR\.old"
  ${IfNot} ${FileExists} "$INSTDIR\.old"
    Delete "$INSTDIR\.done"
  ${EndIf}
  !insertmacro Remove "$INSTDIR\.new"

  Call StartAgain                                        ; (as soon as it can: the lights are off until then)

  ; (an app that is run from its source keeps its windows' places in the same folder: then it isn't ours to remove)
  ReadRegStr $R0 HKCU "${UNINST}" "DisplayName"
  ${If} $R0 == ""
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\app.lightshaders.desktop"
    WriteRegDWORD HKCU "${UNINST}" "OwnSettings" 1
  ${EndIf}
  !insertmacro Shortcut "$SMPROGRAMS" "MenuIcon"

  ; Files that are double-clicked
  WriteRegStr HKCU "Software\Classes\.roomlights" "" "Lightshaders.Room"
  WriteRegStr HKCU "Software\Classes\.ledshader" "" "Lightshaders.Effect"
  WriteRegStr HKCU "Software\Classes\Lightshaders.Room" "" "$(type_room)"
  WriteRegStr HKCU "Software\Classes\Lightshaders.Effect" "" "$(type_effect)"
  WriteRegStr HKCU "Software\Classes\Lightshaders.Room\DefaultIcon" "" '"$INSTDIR\Lightshaders.exe",0'
  WriteRegStr HKCU "Software\Classes\Lightshaders.Effect\DefaultIcon" "" '"$INSTDIR\Lightshaders.exe",0'
  WriteRegStr HKCU "Software\Classes\Lightshaders.Room\shell\open\command" "" '"$INSTDIR\Lightshaders.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Lightshaders.Effect\shell\open\command" "" '"$INSTDIR\Lightshaders.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; Settings > Apps
  WriteRegStr HKCU "${UNINST}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\Lightshaders.exe"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINST}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST}" "EstimatedSize" ${SIZE}

  !insertmacro HasWebView $R0
  ${If} $R0 == ""
    SetDetailsPrint both
    DetailPrint "$(webview)"
    SetDetailsPrint listonly
    InitPluginsDir
    SetOverwrite try                                     ; (if it can't be written, Lightshaders is installed all the same)
    File "/oname=$PLUGINSDIR\webview2.exe" "${WEBVIEW}"
    SetOverwrite on
    ExecWait '"$PLUGINSDIR\webview2.exe" /silent /install'
    !insertmacro HasWebView $R0
    ${If} $R0 == ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(no_webview)" /SD IDOK
    ${EndIf}
  ${EndIf}
SectionEnd

Function .onInstFailed
  SetOutPath "$TEMP"                                     ; (it stands where it was writing, and that couldn't be removed)
  ${If} $Told != "yes"                                   ; a file couldn't be written, and nothing has been touched yet
    !insertmacro Remove "$INSTDIR\.new"
    RMDir "$INSTDIR"
    Call StartAgain                                      ; (only if one that was cut off was put back, which stops what runs)
    SetErrorLevel 2
    MessageBox MB_OK|MB_ICONSTOP "$(no_unpack)" /SD IDOK
  ${EndIf}
FunctionEnd

Function StartAgain                                      ; as it ran before: with its window, or only by the clock
  ${If} $Ran == 10
    Exec '"$INSTDIR\Lightshaders.exe"'
  ${ElseIf} $Ran == 11
    Exec '"$INSTDIR\Lightshaders.exe" --background'
  ${EndIf}
FunctionEnd

; ---- uninstall

!macro RemoveOne PART
  ${If} ${FileExists} "$INSTDIR\${PART}\*.*"
    !insertmacro Remove "$INSTDIR\${PART}"
  ${Else}
    Delete "$INSTDIR\${PART}"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${PART}"
    StrCpy $R1 "failed"
  ${EndIf}
!macroend

; Takes a value of the user's own away only if it is this program's
!macro ForgetType EXT KIND
  ReadRegStr $R0 HKCU "Software\Classes\${EXT}" ""
  ${If} $R0 == "${KIND}"
    DeleteRegValue HKCU "Software\Classes\${EXT}" ""
    DeleteRegKey /ifempty HKCU "Software\Classes\${EXT}"
  ${EndIf}
  DeleteRegKey HKCU "Software\Classes\${KIND}"
!macroend

Function un.onInit
  !insertmacro ItsFolder
  !insertmacro ChooseLanguage
  !insertmacro OnlyOne
  StrCpy $Data ""
  ReadEnvStr $R0 "ROOMLIGHTS_DATA"                       ; (a folder somebody chose themselves is theirs to delete)
  ${If} $R0 == ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\Lightshaders\lightshaders.json"
    StrCpy $Data "$LOCALAPPDATA\Lightshaders"
  ${EndIf}
FunctionEnd

; Everything is asked before anything is done. (Without pages nothing is asked, and the rooms are kept.)
Function un.Ask
  Call un.IsRunning
  ${If} $R2 == "yes"
    MessageBox MB_OKCANCEL|MB_DEFBUTTON2|MB_ICONEXCLAMATION "$(un_running)" IDOK +2
    Abort
  ${EndIf}
  StrCpy $DeleteData ""
  ${If} $Data != ""
    MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION "$(un_data)" IDNO +2
    StrCpy $DeleteData "yes"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  InitPluginsDir
  SetOutPath "$TEMP"
  SetDetailsPrint both
  DetailPrint "$(removing)"
  SetDetailsPrint listonly

  ; (its own copy: the installed one goes, and may be damaged)
  File "/oname=$PLUGINSDIR\stop.exe" "${STAGE}\Lightshaders.exe"
  ExecWait '"$PLUGINSDIR\stop.exe" --setup-stop "$INSTDIR"' $Ran
  StrCpy $R1 ""
  !insertmacro EachPart RemoveOne
  !insertmacro Remove "$INSTDIR\.new"
  !insertmacro Remove "$INSTDIR\.old"
  !insertmacro Remove "$INSTDIR\.gone"
  ${IfNot} ${FileExists} "$INSTDIR\.old"
    Delete "$INSTDIR\.done"
  ${EndIf}
  ${If} $R1 != ""
    MessageBox MB_OK|MB_ICONSTOP "$(un_in_use)" /SD IDOK
    SetErrorLevel 4
    SetDetailsPrint both
    Abort "$(un_in_use)"
  ${EndIf}
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"                                       ; (only if it is empty)

  !insertmacro ForgetShortcut "MenuIcon"
  !insertmacro ForgetShortcut "DesktopIcon"
  !insertmacro ForgetType ".roomlights" "Lightshaders.Room"
  !insertmacro ForgetType ".ledshader" "Lightshaders.Effect"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ReadRegStr $R0 HKCU "${RUN}" "Lightshaders"
  ${If} $R0 == '"$INSTDIR\Lightshaders.exe" --background'
    DeleteRegValue HKCU "${RUN}" "Lightshaders"
    DeleteRegValue HKCU "${APPROVED}" "Lightshaders"
  ${EndIf}
  ReadRegDWORD $R9 HKCU "${UNINST}" "OwnSettings"
  DeleteRegKey HKCU "${UNINST}"

  ; The app's own: where its windows were, and the browser's files. The browser lets go of them a moment after the app has ended,
  ; so it is tried for five seconds.
  ${If} $R9 = 1
    !insertmacro Remove "$LOCALAPPDATA\app.lightshaders.desktop"
  ${EndIf}
  ${If} $DeleteData == "yes"
    !insertmacro Remove "$Data"
    ${If} ${FileExists} "$Data"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(un_data_left)" /SD IDOK
    ${EndIf}
  ${EndIf}
  SetDetailsPrint both
SectionEnd
