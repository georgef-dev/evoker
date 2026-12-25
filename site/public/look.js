// Before anything is drawn: that there are scripts, and the look somebody chose here before.
document.documentElement.classList.add("js");
try { const look = localStorage.getItem("look"); if (look) document.documentElement.dataset.look = look; } catch { /* It goes on without. */ }
