!macro customUnInstall
  ${ifNot} ${isUpdated}
    IfSilent skip_delete_appdata 0
      MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除本地保存的 Hark 账号配置与登录缓存？$\r$\n$\r$\n选择「否」将保留登录状态，方便日后重装继续使用。" IDNO skip_delete_appdata
        RMDir /r "$APPDATA\Hark多账号工作台"
        RMDir /r "$APPDATA\hark-multi-account-desktop"
    skip_delete_appdata:
  ${endIf}
!macroend
