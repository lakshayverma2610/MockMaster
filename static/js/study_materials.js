document.addEventListener('DOMContentLoaded', async function() {
    const materialsGrid = document.getElementById('materials-grid');
    
    try {
        const res = await fetch('/api/student/materials');
        const materials = await res.json();

        if (materials.length > 0) {
            materialsGrid.innerHTML = materials.map(m => `
                <div class="col-md-4 col-sm-6">
                    <div class="material-card h-100" style="background: var(--bg-card); border: 1px solid var(--border-light); border-radius: 12px; padding: 28px; display: flex; flex-direction: column; align-items: center; text-align: center; transition: transform 0.2s, box-shadow 0.2s;">
                        <div style="background: var(--md-primary-container); width: 64px; height: 64px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
                            <i class="fas fa-file-pdf fa-2x" style="color: var(--md-primary);"></i>
                        </div>
                        <h5 style="font-weight: 700; color: var(--text-primary); margin-bottom: 4px; font-size: 1rem;">${m.unit}</h5>
                        <div style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 20px;">${m.subject}</div>
                        <a href="${m.file_url}" target="_blank" style="display: inline-flex; align-items: center; gap: 8px; padding: 10px 24px; background: transparent; color: var(--md-primary); border: 2px solid var(--md-primary); border-radius: 50px; font-weight: 700; font-size: 0.88rem; text-decoration: none; transition: background 0.15s, color 0.15s; width: 100%; justify-content: center;"
                            onmouseover="this.style.background='var(--md-primary)';this.style.color='#fff';"
                            onmouseout="this.style.background='transparent';this.style.color='var(--md-primary)';">
                            <i class="fas fa-book-open"></i> View Notes
                        </a>
                    </div>
                </div>
            `).join('');
        } else {
            materialsGrid.innerHTML = `
                <div class="col-12 text-center p-5">
                    <div style="background: var(--bg-secondary); border-radius: 50%; width: 80px; height: 80px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 20px;">
                        <i class="fas fa-folder-open fa-2x" style="color: var(--text-tertiary);"></i>
                    </div>
                    <h5 style="color: var(--text-secondary);">No materials uploaded</h5>
                    <p style="color: var(--text-tertiary); font-size: 0.85rem;">Your teachers have not uploaded any study notes yet.</p>
                </div>
            `;
        }
    } catch(e) { 
        console.error("Materials Load Error", e);
        materialsGrid.innerHTML = `<div class="col-12 text-center p-4" style="color:#ef4444;">Error loading materials. Please try again.</div>`;
    }
});
