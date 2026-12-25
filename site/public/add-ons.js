// Copying.
for (const button of document.querySelectorAll(".copy")) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.closest("figure").querySelector("code").textContent);
      button.textContent = "Copied";
    } catch { button.textContent = "Could not copy"; }
    setTimeout(() => { button.textContent = "Copy"; }, 1600);
  });
}
