/* ============================================
   MockMaster AI — Global Master Controller
   ============================================ */

document.addEventListener('DOMContentLoaded', function() {
    const html = document.documentElement;

    // --- 1. THEME TOGGLE ---
    const savedTheme = localStorage.getItem('theme') || 'dark';
    html.setAttribute('data-theme', savedTheme);
    const savedAccent = localStorage.getItem('accent') || 'claude';
    if (savedAccent !== 'default') {
        html.setAttribute('data-accent', savedAccent);
    }

    document.querySelectorAll('.theme-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
            html.classList.add('theme-transitioning');
            const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
            html.setAttribute('data-theme', next);
            localStorage.setItem('theme', next);
            setTimeout(() => html.classList.remove('theme-transitioning'), 600);
        });
    });

    // --- 2. GLOBAL PROFILE DROPDOWN ---
    window.toggleProfile = function(e) {
        e.stopPropagation();
        const pd = document.getElementById('profile-dropdown');
        if (pd) {
            pd.style.display = pd.style.display === 'none' || pd.style.display === '' ? 'block' : 'none';
        }
    };
    document.addEventListener('click', () => {
        const pd = document.getElementById('profile-dropdown');
        if (pd) pd.style.display = 'none';
    });

    // --- 3. SIDEBAR & NAVIGATION ---
    const sidebarToggle = document.getElementById('sidebar-toggle');
    const sidebar = document.getElementById('sidebar');
    const mainContent = document.querySelector('.main-content');
    const overlay = document.getElementById('sidebar-overlay');

    if (sidebarToggle && sidebar) {
        sidebarToggle.addEventListener('click', () => {
            const isMobile = window.innerWidth < 992;
            if (isMobile) {
                sidebar.classList.toggle('active');
                if (overlay) overlay.classList.toggle('active');
            } else {
                // Desktop: collapse/expand sidebar
                sidebar.classList.toggle('collapsed');
                if (mainContent) mainContent.classList.toggle('sidebar-collapsed');
            }
        });
    }
    if (overlay && sidebar) {
        overlay.addEventListener('click', () => {
            sidebar.classList.remove('active');
            overlay.classList.remove('active');
        });
    }

    // --- 4. LOADING SCREEN FAILSAFE ---
    const loader = document.getElementById('loading-screen');
    if (loader) {
        const hideLoader = () => {
            loader.classList.add('hidden');
            setTimeout(() => { loader.style.display = 'none'; }, 800);
        };
        const failsafe = setTimeout(hideLoader, 4000);
        window.addEventListener('load', () => {
            clearTimeout(failsafe);
            hideLoader();
        });
    }

    // --- 5. SCROLL REVEAL (IntersectionObserver) ---
    const revealSelectors = '.reveal, .reveal-left, .reveal-right, .reveal-scale';
    const revealElements = document.querySelectorAll(revealSelectors);
    if (revealElements.length > 0) {
        const revealObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('active');
                    revealObserver.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
        revealElements.forEach(el => revealObserver.observe(el));
    }

    // --- 6. BACK TO TOP BUTTON ---
    const backToTop = document.getElementById('back-to-top');
    if (backToTop) {
        window.addEventListener('scroll', () => {
            if (window.scrollY > 300) {
                backToTop.classList.add('visible');
            } else {
                backToTop.classList.remove('visible');
            }
        }, { passive: true });

        backToTop.addEventListener('click', () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
    }

    // --- 7. NAVBAR SCROLL EFFECT ---
    const navbar = document.getElementById('navbar');
    if (navbar) {
        window.addEventListener('scroll', () => {
            navbar.classList.toggle('scrolled', window.scrollY > 20);
        }, { passive: true });
    }

    // --- 8. HAMBURGER MENU (Landing page mobile) ---
    const hamburger = document.getElementById('hamburger');
    const mobileNav = document.getElementById('mobile-nav');
    if (hamburger && mobileNav) {
        hamburger.addEventListener('click', () => {
            hamburger.classList.toggle('active');
            mobileNav.classList.toggle('active');
        });
        mobileNav.querySelectorAll('a').forEach(link => {
            link.addEventListener('click', () => {
                hamburger.classList.remove('active');
                mobileNav.classList.remove('active');
            });
        });
    }

    // --- 9. SMOOTH SCROLL FOR ANCHOR LINKS ---
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function(e) {
            const targetId = this.getAttribute('href');
            if (targetId === '#') return;
            const target = document.querySelector(targetId);
            if (target) {
                e.preventDefault();
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    });

    // --- 10. FEEDBACK MODAL ---
    const openFeedback = document.getElementById('open-feedback');
    const openFeedbackMobile = document.getElementById('open-feedback-mobile');
    const closeFeedback = document.getElementById('close-feedback');
    const feedbackModal = document.getElementById('feedback-modal');
    const feedbackOverlay = document.getElementById('feedback-overlay');

    const toggleFeedback = (show) => {
        if (feedbackModal) feedbackModal.classList.toggle('active', show);
        if (feedbackOverlay) feedbackOverlay.classList.toggle('active', show);
    };

    if (openFeedback) openFeedback.addEventListener('click', (e) => { e.preventDefault(); toggleFeedback(true); });
    if (openFeedbackMobile) openFeedbackMobile.addEventListener('click', (e) => { e.preventDefault(); toggleFeedback(true); });
    if (closeFeedback) closeFeedback.addEventListener('click', () => toggleFeedback(false));
    if (feedbackOverlay) feedbackOverlay.addEventListener('click', () => toggleFeedback(false));

    // Feedback stars
    const starsContainer = document.querySelector('.feedback-stars .stars');
    if (starsContainer) {
        let selectedRating = 0;
        starsContainer.querySelectorAll('i').forEach(star => {
            star.addEventListener('mouseenter', function() {
                const val = parseInt(this.dataset.star);
                starsContainer.querySelectorAll('i').forEach((s, i) => {
                    s.classList.toggle('star-hover', i < val);
                });
            });
            star.addEventListener('mouseleave', () => {
                starsContainer.querySelectorAll('i').forEach((s, i) => {
                    s.classList.remove('star-hover');
                });
            });
            star.addEventListener('click', function() {
                selectedRating = parseInt(this.dataset.star);
                starsContainer.querySelectorAll('i').forEach((s, i) => {
                    s.className = i < selectedRating ? 'fas fa-star star-active' : 'far fa-star';
                });
            });
        });
    }

    // Feedback char count
    const feedbackText = document.getElementById('feedback-text');
    const charCount = document.getElementById('char-count');
    if (feedbackText && charCount) {
        feedbackText.addEventListener('input', () => {
            charCount.textContent = feedbackText.value.length;
        });
    }

    // --- 11. GLOBAL NOTIFICATION BELL DROPDOWN ---
    const notificationBtn = document.querySelector('.notification-btn');
    if (notificationBtn) {
        // 1. Create a wrapper or use the existing wrapper if it's already there
        let wrapper = notificationBtn.parentElement;
        if (wrapper && !wrapper.classList.contains('notification-wrapper')) {
            const newWrapper = document.createElement('div');
            newWrapper.className = 'notification-wrapper';
            newWrapper.style.display = 'inline-flex';
            newWrapper.style.alignItems = 'center';
            newWrapper.style.position = 'relative';
            
            let siblingDropdown = notificationBtn.nextElementSibling;
            
            notificationBtn.parentNode.insertBefore(newWrapper, notificationBtn);
            newWrapper.appendChild(notificationBtn);
            
            if (siblingDropdown && (siblingDropdown.classList.contains('notification-dropdown') || siblingDropdown.id === 'bell-notification-list')) {
                newWrapper.appendChild(siblingDropdown);
            }
            wrapper = newWrapper;
        }

        // 2. Ensure button and dot IDs
        if (!notificationBtn.id) notificationBtn.id = 'notification-btn';
        let dot = notificationBtn.querySelector('.notification-dot');
        if (dot && !dot.id) dot.id = 'bell-dot';

        // 3. Create dropdown if not present
        let dropdown = wrapper.querySelector('.notification-dropdown');
        if (!dropdown) {
            dropdown = document.createElement('div');
            dropdown.id = 'bell-notification-list';
            dropdown.className = 'notification-dropdown';
            wrapper.appendChild(dropdown);
        }

        // 4. Function to render notifications
        const renderNotifications = async () => {
            let notifications = [];
            let currentSubjectToDismiss = null;
            
            // Try fetching from curriculum API for unlocked subjects
            try {
                const res = await fetch('/api/student/curriculum');
                if (res.ok) {
                    const data = await res.json();
                    const activeSubjects = data.subjects || [];
                    const professorName = data.last_professor || "Your Professor";
                    
                    if (activeSubjects.length > 0) {
                        const latestSub = activeSubjects[activeSubjects.length - 1];
                        currentSubjectToDismiss = latestSub.name;
                        
                        if (localStorage.getItem('dismissedSubject') !== currentSubjectToDismiss) {
                            notifications.push({
                                type: 'unlock',
                                iconClass: 'fas fa-unlock-alt',
                                colorClass: 'blue',
                                text: `Prof. <strong>${professorName}</strong> unlocked <strong>${latestSub.name}</strong> for your section.`,
                                time: 'Just now'
                            });
                        }
                    }
                }
            } catch (err) {
                console.warn("Failed to fetch curriculum notifications", err);
            }
            
            // Add default welcome/tip notifications
            if (localStorage.getItem('welcomeNotificationsDismissed') !== 'true') {
                notifications.push({
                    type: 'welcome',
                    iconClass: 'fas fa-robot',
                    colorClass: 'green',
                    text: 'Welcome to MockMaster! Try starting a new mock interview.',
                    time: '1 hour ago'
                });
                notifications.push({
                    type: 'tip',
                    iconClass: 'fas fa-lightbulb',
                    colorClass: 'orange',
                    text: 'Tip: Go to Breakout Learning to study and collaborate in groups.',
                    time: '2 hours ago'
                });
            }
            
            // Build the HTML
            const headerHTML = `
                <div class="notification-dropdown-header">
                    <h6>Notifications</h6>
                    <span class="notification-count" id="notification-count-badge">${notifications.length}</span>
                </div>
            `;
            
            let listHTML = '<div class="notification-dropdown-list">';
            if (notifications.length === 0) {
                listHTML += `
                    <div style="padding: 24px 16px; text-align: center; color: var(--text-tertiary); font-size: 0.8rem;">
                        <i class="fas fa-check-circle fa-2x mb-2" style="color: var(--success); opacity: 0.7;"></i>
                        <div>All caught up!</div>
                    </div>
                `;
            } else {
                notifications.forEach(notif => {
                    listHTML += `
                        <div class="notification-item">
                            <div class="notification-item-icon ${notif.colorClass}">
                                <i class="${notif.iconClass}"></i>
                            </div>
                            <div class="notification-item-content">
                                <div class="notification-item-text">${notif.text}</div>
                                <div class="notification-item-time">${notif.time}</div>
                            </div>
                        </div>
                    `;
                });
            }
            listHTML += '</div>';
            
            const footerHTML = notifications.length > 0 ? `
                <div class="notification-dropdown-footer">
                    <a id="clear-all-notifications-btn">Mark all as read</a>
                </div>
            ` : '';
            
            dropdown.innerHTML = headerHTML + listHTML + footerHTML;
            
            // Hide notification dot if there are no notifications
            if (notifications.length === 0 && dot) {
                dot.style.display = 'none';
            }
            
            // Click handler for clearing notifications
            const clearBtn = dropdown.querySelector('#clear-all-notifications-btn');
            if (clearBtn) {
                clearBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    
                    // Save dismissal to localStorage
                    localStorage.setItem('welcomeNotificationsDismissed', 'true');
                    if (currentSubjectToDismiss) {
                        localStorage.setItem('dismissedSubject', currentSubjectToDismiss);
                    }
                    const listContainer = dropdown.querySelector('.notification-dropdown-list');
                    if (listContainer) {
                        listContainer.innerHTML = `
                            <div style="padding: 24px 16px; text-align: center; color: var(--text-tertiary); font-size: 0.8rem;">
                                <i class="fas fa-check-circle fa-2x mb-2" style="color: var(--success); opacity: 0.7;"></i>
                                <div>All caught up!</div>
                            </div>
                        `;
                    }
                    const badge = dropdown.querySelector('#notification-count-badge');
                    if (badge) badge.textContent = '0';
                    if (dot) dot.style.display = 'none';
                    
                    // Hide the footer when there are no notifications
                    const footer = dropdown.querySelector('.notification-dropdown-footer');
                    if (footer) footer.style.display = 'none';
                });
            }
        };

        // Render initially
        renderNotifications();

        // 5. Click event listener to toggle dropdown
        notificationBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            dropdown.classList.toggle('active');
            
            // Clear the notification dot when opened
            if (dot) {
                dot.style.display = 'none';
            }
        });

        // Click outside to close
        document.addEventListener('click', function(e) {
            if (!wrapper.contains(e.target)) {
                dropdown.classList.remove('active');
            }
        });
    }

});