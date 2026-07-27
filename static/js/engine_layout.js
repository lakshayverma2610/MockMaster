export class LayoutEngine {
    constructor() {
        this.mode = 'desktop'; // desktop, tablet, mobile-portrait, mobile-landscape
        this.resizeTimeout = null;
        this.wbResizeObserver = null;
        
        window.addEventListener('resize', () => this.handleResize());
        window.addEventListener('orientationchange', () => setTimeout(() => this.handleResize(), 100));
        
        // Initial setup
        this.handleResize();
    }

    handleResize() {
        if (this.resizeTimeout) cancelAnimationFrame(this.resizeTimeout);
        this.resizeTimeout = requestAnimationFrame(() => {
            const width = window.innerWidth;
            const height = window.innerHeight;
            const isLandscape = width > height;
            // Enhanced Touch Detection
            const hasTouchPointer = window.matchMedia("(pointer: coarse)").matches;
            const hasTouchEvents = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
            const isTouch = hasTouchPointer || hasTouchEvents;
            const shortestSide = Math.min(width, height);

            // Classification Logic
            if (isTouch || (isLandscape && height < 500)) {
                // If it's physically impossible to be a desktop display (height < 500), force mobile.
                if (shortestSide < 600 || (isLandscape && height < 500)) {
                    this.mode = isLandscape ? 'mobile-landscape' : 'mobile-portrait';
                } else {
                    this.mode = isLandscape ? 'tablet-landscape' : 'tablet-portrait';
                }
                
                // Extremely large touch screens can be classified as desktop
                if (width >= 1400 && !isLandscape) this.mode = 'tablet-portrait';
                if (width >= 1400 && isLandscape) this.mode = 'desktop'; // Hybrid fallback for huge touch displays
                
            } else {
                // Non-touch (fine pointer)
                if (width <= 768 || height < 500) {
                    this.mode = isLandscape ? 'mobile-landscape' : 'mobile-portrait'; // Unlikely desktop dimensions, but fallback safe
                } else {
                    this.mode = 'desktop';
                }
            }

            // Broadcast mode to CSS
            document.documentElement.setAttribute('data-viewport', this.mode);
            
            // Broadcast Dynamic Layout Tokens
            document.documentElement.style.setProperty('--viewport-h', `${height}px`);
            document.documentElement.style.setProperty('--viewport-w', `${width}px`);
            
            this.adjustVideoLayout();
        });
    }

    adjustVideoLayout() {
        const grid = document.getElementById('video-grid');
        if (!grid) return;
        const cards = grid.querySelectorAll('.video-card');
        const count = cards.length;
        if (count === 0) return;

        // Reset all grid spans
        cards.forEach(c => { c.style.gridColumn = ''; c.style.gridRow = ''; });

        if (this.mode === 'mobile-portrait' || this.mode === 'tablet-portrait') {
            document.documentElement.style.setProperty('--tile-aspect-ratio', count <= 2 ? 'auto' : '4/3');
            if (count === 1) {
                grid.style.gridTemplateColumns = '1fr';
                grid.style.gridTemplateRows = '1fr';
            } else if (count === 2) {
                grid.style.gridTemplateColumns = '1fr';
                grid.style.gridTemplateRows = '1fr 1fr';
            } else {
                grid.style.gridTemplateColumns = '1fr 1fr';
                grid.style.gridTemplateRows = `repeat(${Math.ceil(count / 2)}, 1fr)`;
            }
        } else if (this.mode === 'mobile-landscape') {
            document.documentElement.style.setProperty('--tile-aspect-ratio', 'auto');
            if (count === 1) {
                grid.style.gridTemplateColumns = '1fr';
            } else {
                grid.style.gridTemplateColumns = `repeat(${Math.ceil(count / 2)}, 1fr)`;
                grid.style.gridTemplateRows = count > 2 ? '1fr 1fr' : '1fr';
            }
        } else if (this.mode === 'tablet-landscape') {
            document.documentElement.style.setProperty('--tile-aspect-ratio', '16/9');
            if (count === 1) {
                grid.style.gridTemplateColumns = '1fr';
            } else if (count <= 4) {
                grid.style.gridTemplateColumns = '1fr 1fr';
                grid.style.gridTemplateRows = '1fr 1fr';
            } else {
                grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
                grid.style.gridTemplateRows = `repeat(${Math.ceil(count / 3)}, 1fr)`;
            }
        } else {
            // Desktop
            document.documentElement.style.setProperty('--tile-aspect-ratio', '16/9');
            if (count === 1) {
                grid.style.gridTemplateColumns = '1fr';
            } else if (count === 2) {
                grid.style.gridTemplateColumns = '1fr 1fr';
            } else if (count <= 4) {
                grid.style.gridTemplateColumns = '1fr 1fr';
                grid.style.gridTemplateRows = '1fr 1fr';
            } else {
                grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
                grid.style.gridTemplateRows = `repeat(${Math.ceil(count / 3)}, 1fr)`;
            }
        }
    }

    initWhiteboardResize(canvas, context) {
        if (!this.wbResizeObserver) {
            this.wbResizeObserver = new ResizeObserver(() => {
                const rect = canvas.parentElement.getBoundingClientRect();
                let temp = null;
                if (canvas.width > 0 && canvas.height > 0) {
                    temp = context.getImageData(0, 0, canvas.width, canvas.height);
                }
                canvas.width = rect.width;
                canvas.height = rect.height;
                if (temp) context.putImageData(temp, 0, 0);
            });
            this.wbResizeObserver.observe(canvas.parentElement);
        }
    }
}
