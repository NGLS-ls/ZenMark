!macro customInstall
  CreateDirectory "$SMPROGRAMS\墨简 Markdown"
  CreateShortCut "$SMPROGRAMS\墨简 Markdown\卸载 墨简 Markdown.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "" "$INSTDIR\${UNINSTALL_FILENAME}" 0
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\墨简 Markdown\卸载 墨简 Markdown.lnk"
  RMDir "$SMPROGRAMS\墨简 Markdown"
!macroend
