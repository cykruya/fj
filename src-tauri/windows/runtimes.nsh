; The runtimes this installer carries, and when it runs them. Included by
; installer.nsi (`bundle.windows.nsis.installerHooks`). scripts/download-bin.mjs
; puts the two files in place and checks their hashes.

!define RUNTIMES "${__FILEDIR__}\..\resources\installer"

; The last WebView2 Runtime before Edge's sidebar. It cannot sit beside a newer
; Edge channel's runtime, so a machine kept on Edge 96 needs exactly this one.
!define WEBVIEW2_VERSION "96.0.1054.62"

; Visual Studio 2019's C++ runtime: what cl 14.29 binaries need at least.
!define VCREDIST_MINOR 29

; Installs the offline WebView2 Runtime when there is none, or only an older one.
; An equal or newer runtime is left alone: Windows shares it between apps.
!macro InstallWebView2
  ${If} ${RunningX64}
    ReadRegStr $4 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${Else}
    ReadRegStr $4 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}
  ${If} $4 == ""
    ReadRegStr $4 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}

  ; 1: the bundled version is the newer one.
  StrCpy $5 1
  ${If} $4 != ""
    ${VersionCompare} "${WEBVIEW2_VERSION}" "$4" $5
  ${EndIf}

  ${If} $5 = 1
    DetailPrint "$(installingWebview2)"
    InitPluginsDir
    File "/oname=$PLUGINSDIR\WebView2Runtime.exe" "${RUNTIMES}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
    ExecWait '"$PLUGINSDIR\WebView2Runtime.exe" /silent /install' $1
    ${If} $1 = 0
      DetailPrint "$(webview2InstallSuccess)"
    ${Else}
      DetailPrint "$(webview2InstallError)"
      Abort "$(webview2AbortError)"
    ${EndIf}
    Delete "$PLUGINSDIR\WebView2Runtime.exe"
  ${EndIf}
!macroend

; Installs the VC++ 2015-2019 runtime the engine's DLLs link against, unless one
; at least that new is there (every 14.x runtime replaces the earlier ones).
!macro InstallVCRedist
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Minor"
  ${If} $0 < ${VCREDIST_MINOR}
    ReadRegDWORD $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Minor"
  ${EndIf}

  ${If} $0 < ${VCREDIST_MINOR}
    DetailPrint "Installing the Visual C++ runtime..."
    InitPluginsDir
    File "/oname=$PLUGINSDIR\vc_redist.x64.exe" "${RUNTIMES}\vc_redist.x64.exe"
    ExecWait '"$PLUGINSDIR\vc_redist.x64.exe" /install /quiet /norestart' $2
    ; 1638: a newer one is installed. 3010: installed, restart pending.
    ${If} $2 <> 0
    ${AndIf} $2 <> 1638
    ${AndIf} $2 <> 3010
      MessageBox MB_ICONEXCLAMATION|MB_YESNO "The Visual C++ runtime could not be installed (code $2). Local models will not run without it. Continue anyway?" /SD IDYES IDYES vcredist_done
      Abort "The Visual C++ runtime could not be installed."
      vcredist_done:
    ${EndIf}
    Delete "$PLUGINSDIR\vc_redist.x64.exe"
  ${EndIf}
!macroend
