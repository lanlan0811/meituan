; 自定义卸载步骤（electron-builder 会在 NSIS 脚本里 include 这个文件）。
;
; 开机自启是我们自己在应用里写进 HKCU Run 的，安装包并不知道它，
; 所以卸载时必须手动删掉，否则会在注册表里留下一条指向已删除 exe 的自启项。
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.dental.ops"
  ; 自启初始化标记：删掉它，重装后首次启动会重新按安装路径写一次
  Delete "$LOCALAPPDATA\dental-ops\.autostart-path"
!macroend
