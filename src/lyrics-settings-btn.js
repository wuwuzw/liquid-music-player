/* ===== 桌面歌词设置按钮窗口 ===== */
const btn = document.getElementById('settingsBtn');

// 当前工具栏是否展开
let toolbarExpanded = false;

// 点击按钮 → 切换工具栏
btn.addEventListener('click', () => {
  toolbarExpanded = !toolbarExpanded;
  btn.classList.toggle('active', toolbarExpanded);
  window.api.lyricsSettingsToggleToolbar(toolbarExpanded);
});

// 接收主进程推送的工具栏展开状态（主窗口也可控制）
window.api.onSettingsToolbarState((expanded) => {
  toolbarExpanded = !!expanded;
  btn.classList.toggle('active', toolbarExpanded);
});
