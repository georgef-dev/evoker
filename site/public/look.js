// The look somebody chose here before, put on before anything is drawn.
try { const look = localStorage.getItem("look"); if (look) document.documentElement.dataset.look = look; } catch { /* It goes on without. */ }
