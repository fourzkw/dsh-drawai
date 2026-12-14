Unicode true
RequestExecutionLevel user
SetCompressor zlib
SetDatablockOptimize off
ManifestDPIAware true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APP "DrawAI Studio"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\DrawAI.Studio.${IDENTITY}"
!define TITLE "DrawAI Studio · ${IDENTITY}"
Name "${APP}"
OutFile "${RESULT}"
InstallDir "$LOCALAPPDATA\Programs\DrawAI Studio\${IDENTITY}"
!define MUI_ICON "${RAWICON}"
!define MUI_UNICON "${RAWICON}"
!define MUI_WELCOMEPAGE_TITLE "安装 DrawAI Studio"
!define MUI_WELCOMEPAGE_TEXT "本机预览版。随附独立运行环境、素材和《拾音》示例。$\r$\n$\r$\n使用系统已有的 Chrome 或 Edge。安装仅针对当前用户。$\r$\n$\r$\n工程库与 DSH 插件共享。卸载仅移除此版本的程序。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\DrawAI.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 DrawAI"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var portable

Function .onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $portable 0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PORTABLE" $1
  ${IfNot} ${Errors}
    StrCpy $portable 1
    ReadEnvStr $0 "DRAWAI_PORTABLE_DIR"
    StrCmp $0 "" invalid
    ${GetParent} "$0" $1
    ${GetFileName} "$0" $3
    StrCmp $1 "" invalid
    StrCmp $3 "" invalid
    StrCmp $3 "." invalid
    StrCmp $3 ".." invalid
    GetFullPathName $2 "$1"
    StrCmp $1 "$2" +2
    Goto invalid
    StrCpy $INSTDIR "$2\$3"
  ${Else}
    ReadEnvStr $0 "DRAWAI_PORTABLE_DIR"
    StrCmp $0 "" +2
    Goto invalid
    ; Ordinary installs live outside all shared resources and project roots.
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\DrawAI Studio\${IDENTITY}"
  ${EndIf}
  ClearErrors
  Return
invalid:
  Abort
FunctionEnd

Section "DrawAI Studio"
  ; Do not overlay an old install, a project, or an unrelated directory.
  IfFileExists "$INSTDIR\*.*" occupied
  IfFileExists "$INSTDIR" occupied
  CreateDirectory "$INSTDIR"
  IfErrors failed
  SetOutPath "$INSTDIR"
  SetOverwrite off
  File /r "${STAGE}\*.*"
  IfErrors failed
  IfFileExists "$INSTDIR\DrawAI.exe" +2
  Goto failed
  IfFileExists "$INSTDIR\app\runtime\node.exe" +2
  Goto failed
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed
  FileOpen $0 "$INSTDIR\DrawAI.install" w
  IfErrors failed
  FileWrite $0 "${IDENTITY}"
  FileClose $0
  ${If} $portable == 0
    CreateDirectory "$SMPROGRAMS\DrawAI Studio"
    CreateShortCut "$SMPROGRAMS\DrawAI Studio\${TITLE}.lnk" "$INSTDIR\DrawAI.exe"
    WriteRegStr HKCU "${REG}" "DisplayName" "${TITLE}"
    WriteRegStr HKCU "${REG}" "DisplayVersion" "${IDENTITY}"
    WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\DrawAI.exe"
    WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REG}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
    WriteRegDWORD HKCU "${REG}" "NoModify" 1
    WriteRegDWORD HKCU "${REG}" "NoRepair" 1
  ${EndIf}
  Goto done
occupied:
  MessageBox MB_ICONSTOP "目标目录已存在。请先检查此版本的安装状态，或选择新的空路径。" /SD IDOK
  Abort
failed:
  MessageBox MB_ICONSTOP "程序文件写入失败。请检查权限和剩余磁盘空间。工程库未变更。" /SD IDOK
  Abort
done:
SectionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  ClearErrors
  FileOpen $0 "$INSTDIR\DrawAI.install" r
  IfErrors invalid
  FileRead $0 $1
  FileClose $0
  StrCmp $1 "${IDENTITY}" valid
invalid:
  MessageBox MB_ICONSTOP "未找到与该版本匹配的安装记录。没有移除任何文件。" /SD IDOK
  Abort
valid:
FunctionEnd

Function un.CheckDirectory
  Pop $0
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
  IntCmp $1 -1 done
  IntOp $1 $1 & 0x400
  IntCmp $1 0 done
  MessageBox MB_ICONSTOP "安装目录内发现重解析点。为保护外部文件，请先检查 $0" /SD IDOK
  Abort
done:
FunctionEnd

Function un.CheckRunning
  IfFileExists "$INSTDIR\app\runtime\node.exe" 0 done
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\app\runtime\node.exe", i 0x80000000, i 0, p 0, i 3, i 0x80, p 0) p.r1'
  IntCmp $1 -1 busy
  System::Call 'kernel32::CloseHandle(p r1)'
  Goto done
busy:
  MessageBox MB_ICONSTOP "请先关闭此版本的 DrawAI 和关联工具，再卸载。" /SD IDOK
  Abort
done:
FunctionEnd

Section "Uninstall"
  !include "${REMOVAL}"
  ReadRegStr $0 HKCU "${REG}" "InstallLocation"
  ${If} $0 == "$INSTDIR"
    Delete "$SMPROGRAMS\DrawAI Studio\${TITLE}.lnk"
    RMDir "$SMPROGRAMS\DrawAI Studio"
    DeleteRegKey HKCU "${REG}"
  ${EndIf}
  Delete "$INSTDIR\DrawAI.install"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
