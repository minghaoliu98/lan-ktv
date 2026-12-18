; LAN KTV 安装程序的附加步骤：安装完成后询问是否安装伴唱用的虚拟声卡 VB-Cable。
; VB-Cable 是 VB-Audio 的捐赠软件（https://vb-cable.com），驱动包原样随本程序分发。
; 静默安装（/S）时不询问；已装过 VB-Cable 时也不询问。

!macro customInstall
  IfSilent vbcable_done
  ; 安装程序是 32 位的：System32 会被重定向，先查 Sysnative（真正的 64 位 System32）
  IfFileExists "$WINDIR\Sysnative\drivers\vbaudio_cable64_win10.sys" vbcable_done
  IfFileExists "$WINDIR\System32\drivers\vbaudio_cable64_win10.sys" vbcable_done
  IfFileExists "$INSTDIR\resources\vbcable\VBCABLE_Setup_x64.exe" 0 vbcable_done
  MessageBox MB_YESNO|MB_ICONQUESTION "要现在安装伴唱用的虚拟声卡 VB-Cable 吗？$\r$\n$\r$\n\
VB-Cable 由 VB-Audio 出品（vb-cable.com），是捐赠软件：可以免费使用，觉得好用可以到官网捐赠或购买授权支持作者。$\r$\n$\r$\n\
接下来会请求管理员权限，在弹出的 VB-Cable 窗口里点「Install Driver」，装完后重启电脑。$\r$\n$\r$\n\
不装也能正常唱歌，只是不能切换伴唱（消除人声）；以后可以在 LAN KTV 的「设置」里再装。" IDNO vbcable_done
  ExecShell "runas" "$INSTDIR\resources\vbcable\VBCABLE_Setup_x64.exe"
  vbcable_done:
!macroend
