// Add this to your existing app.js or create a new file

// Add checkbox to HTML for Blender separation option
function addBlenderSeparationOption() {
    const controlGroup = document.createElement('div');
    controlGroup.className = 'control-group';
    controlGroup.innerHTML = `
        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" id="use-blender-separation" style="width: auto;">
            <span>Use Blender Separation (slower, better results)</span>
        </label>
        <small style="color: var(--text-muted); font-size: 0.75rem; margin-top: 4px; display: block;">
            Separates actual parts (dome, beads, hooks) instead of horizontal bands. Takes 5-30 seconds.
        </small>
    `;
    
    // Insert before the render button
    const renderBtn = document.getElementById('render-btn');
    renderBtn.parentElement.insertBefore(controlGroup, renderBtn);
}

// Call this when page loads
document.addEventListener('DOMContentLoaded', () => {
    addBlenderSeparationOption();
});

// Function to separate STL using Blender
async function separateWithBlender(stlFile) {
    try {
        const response = await fetch('/api/separate-stl', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stl_file: stlFile })
        });
        
        const data = await response.json();
        
        if (data.error) {
            throw new Error(data.error);
        }
        
        return data;
    } catch (error) {
        console.error('Blender separation error:', error);
        throw error;
    }
}

// Export for use in main app
window.separateWithBlender = separateWithBlender;
