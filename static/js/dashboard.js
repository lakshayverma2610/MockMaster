document.addEventListener('DOMContentLoaded', async function() {

// Watch for theme/accent changes to redraw charts dynamically
let chartInstances = [];
const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
        if (mutation.attributeName === 'data-theme' || mutation.attributeName === 'data-accent') {
            if (window.currentStatsData) {
                // Destroy old charts (Chart.instances is an object, not an array)
                Object.values(Chart.instances).forEach(c => c.destroy());
                setTimeout(() => initCharts(window.currentStatsData), 50);
            }
        }
    });
});
observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] });


    // 2. Data Sync
    try {
        const [userRes, statsRes] = await Promise.all([
            fetch('/auth/info'),
            fetch('/api/student/stats'),
        ]);
        
        const userData = await userRes.json();
        const stats = await statsRes.json();
        window.currentStatsData = stats;

        // Inject Identity
        const welcomeText = document.getElementById('welcome-text');
        if (welcomeText) {
            const name = userData.name || 'Student';
            welcomeText.innerHTML = `Welcome back, <span>${name}</span>.`;
        }

        document.querySelectorAll('.dropdown-user-name').forEach(el => el.innerText = userData.name || '');
        document.querySelectorAll('.dropdown-user-role').forEach(el => el.innerText = userData.role || 'Student');

        // Animate Stats
        const animate = (id, val) => {
            const el = document.getElementById(id);
            if (!el) return;
            let start = 0;
            const end = parseFloat(val) || 0;
            if (end === 0) { el.textContent = '0'; return; }
            const duration = 900;
            const startTime = performance.now();
            const tick = (now) => {
                const progress = Math.min((now - startTime) / duration, 1);
                const ease = 1 - Math.pow(1 - progress, 3); // ease-out cubic
                el.textContent = Math.round(ease * end);
                if (progress < 1) requestAnimationFrame(tick);
                else el.textContent = end;
            };
            requestAnimationFrame(tick);
        };
        animate('stat-total', stats.total);
        animate('stat-correct', stats.correct);
        animate('stat-wrong', stats.wrong);
        animate('stat-score', stats.total_score);

        // Activity List
        const list = document.getElementById('activity-list');
        if (list) {
            if (!stats.recent || stats.recent.length === 0) {
                list.innerHTML = `<li style="padding:24px 0;text-align:center;font-size:0.83rem;color:var(--text-tertiary);">
                    <i class="fas fa-microphone-slash" style="opacity:0.3;font-size:1.4rem;display:block;margin-bottom:8px;"></i>
                    No interviews yet. Start your first session!
                </li>`;
            } else {
                list.innerHTML = stats.recent.map((act, i) => `
                    <li class="activity-item" style="animation-delay:${i * 60}ms">
                        <div class="activity-icon">
                            <i class="fas fa-microphone"></i>
                        </div>
                        <div class="activity-info">
                            <div class="title">${act.topic}</div>
                            <div class="subtitle">${act.date}</div>
                        </div>
                        <div class="activity-score">
                            <div class="score">${act.score}/10</div>
                        </div>
                    </li>
                `).join('');
            }
        }

        // Charts
        // Ensure CSS variables are parsed
        setTimeout(() => {
            initCharts(stats);
        }, 50);

    } catch (err) { console.error("Dashboard failed:", err); }
});

function getAccentColor() {
    // Read CSS variable at runtime so charts always match the chosen accent
    const style = getComputedStyle(document.documentElement);
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    return {
        chart1:  style.getPropertyValue('--chart-1').trim()  || '#ffffff',
        chart2:  style.getPropertyValue('--chart-2').trim()  || '#d8dce2',
        chart3:  style.getPropertyValue('--chart-3').trim()  || '#a2a7b1',
        chart4:  style.getPropertyValue('--chart-4').trim()  || '#6b7280',
        wrong:   style.getPropertyValue('--chart-wrong').trim() || '#ef4444',
        grid:    style.getPropertyValue('--chart-grid').trim() || 'rgba(255,255,255,0.06)',
        tick:    style.getPropertyValue('--md-on-surface-variant').trim() || '#d8dce2',
        surface: isLight ? '#ffffff' : '#1e1e1e', // Hardcode hex for canvas compatibility
    };
}

function initCharts(stats) {
    const c = getAccentColor();

    function renderLineChart(ctxId, labels, data) {
        const ctx = document.getElementById(ctxId);
        if (!ctx) return;
        new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels || [],
                datasets: [{
                    data: data || [],
                    borderColor: c.chart1,
                    borderWidth: 2.5,
                    tension: 0.45,
                    fill: true,
                    backgroundColor: (chartCtx) => {
                        const gradient = chartCtx.chart.ctx.createLinearGradient(0, 0, 0, 260);
                        gradient.addColorStop(0, c.chart1 + '30');
                        gradient.addColorStop(1, c.chart1 + '00');
                        return gradient;
                    },
                    pointBackgroundColor: c.chart1,
                    pointBorderColor: c.surface,
                    pointBorderWidth: 2,
                    pointRadius: 4,
                    pointHoverRadius: 7,
                    pointHoverBackgroundColor: c.chart1,
                    pointHoverBorderColor: c.surface,
                    pointHoverBorderWidth: 2,
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 1000, easing: 'easeOutQuart' },
                plugins: { legend: { display: false } },
                scales: {
                    y: {
                        min: 0, max: 100,
                        grid: { color: c.grid },
                        ticks: { color: c.tick, font: { size: 11 }, padding: 6 },
                        border: { display: false }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: c.tick, font: { size: 11 }, padding: 4, maxRotation: 45, maxTicksLimit: 6 },
                        border: { display: false }
                    }
                }
            }
        });
    }

    function renderDonutChart(ctxId, correct, total) {
        const ctx = document.getElementById(ctxId);
        if (!ctx) return;
        const wrong = total - correct;
        new Chart(ctx, {
            type: 'doughnut',
            plugins: [ChartDataLabels],
            data: {
                labels: ['Correct', 'Incorrect'],
                datasets: [{
                    data: [correct || 0, wrong || 0],
                    backgroundColor: [c.chart1, c.chart3],
                    borderColor: [c.surface, c.surface],
                    borderWidth: 3,
                    hoverOffset: 8,
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '68%',
                animation: { animateRotate: true, duration: 900, easing: 'easeOutQuart' },
                plugins: {
                    datalabels: {
                        color: function(context) {
                            return context.dataIndex === 0 ? c.surface : '#ffffff';
                        },
                        font: { weight: 'bold', size: 13 },
                        formatter: function(value, context) {
                            const sum = context.chart.data.datasets[0].data.reduce((a, b) => a + b, 0);
                            if (sum === 0) return '';
                            return Math.round((value * 100) / sum) + '%';
                        }
                    },
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: c.tick,
                            font: { size: 11 },
                            padding: 16,
                            boxWidth: 10,
                            boxHeight: 10,
                            usePointStyle: true,
                            pointStyle: 'circle'
                        }
                    }
                }
            }
        });
    }

    // ── Helper to render Empty State ──
    function renderEmptyState(ctxId, message) {
        const canvas = document.getElementById(ctxId);
        if (!canvas) return;
        const container = canvas.parentElement;
        canvas.style.display = 'none';
        
        const emptyDiv = document.createElement('div');
        emptyDiv.style.position = 'absolute';
        emptyDiv.style.inset = '0';
        emptyDiv.style.display = 'flex';
        emptyDiv.style.flexDirection = 'column';
        emptyDiv.style.alignItems = 'center';
        emptyDiv.style.justifyContent = 'center';
        emptyDiv.style.color = c.tick;
        emptyDiv.style.opacity = '0.6';
        emptyDiv.style.fontSize = '0.85rem';
        
        emptyDiv.innerHTML = `<i class="fas fa-chart-line" style="font-size:1.5rem;margin-bottom:8px;opacity:0.5;"></i><span>${message}</span>`;
        container.appendChild(emptyDiv);
    }

    // ── Practice Charts ──
    if (stats.practice_data && stats.practice_data.length > 0) {
        renderLineChart('performanceChart', stats.practice_labels, stats.practice_data);
        const getCorrect = (data) => data.filter(s => s >= 50).length;
        const practiceCorrect = getCorrect(stats.practice_data);
        const practiceTotal = stats.practice_data.length;
        renderDonutChart('accuracyChart', practiceCorrect, practiceTotal);
    } else {
        renderEmptyState('performanceChart', 'No practice data yet');
        renderEmptyState('accuracyChart', 'No accuracy data yet');
    }

    // ── Assignment Charts ──
    if (stats.assignment_data && stats.assignment_data.length > 0) {
        renderLineChart('assignmentPerformanceChart', stats.assignment_labels, stats.assignment_data);
        const getCorrect = (data) => data.filter(s => s >= 50).length;
        const assignCorrect = getCorrect(stats.assignment_data);
        const assignTotal = stats.assignment_data.length;
        renderDonutChart('assignmentAccuracyChart', assignCorrect, assignTotal);
    } else {
        renderEmptyState('assignmentPerformanceChart', 'No assignment data yet');
        renderEmptyState('assignmentAccuracyChart', 'No accuracy data yet');
    }
}