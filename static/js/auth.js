document.addEventListener('DOMContentLoaded', async function () {
  const signInPanel = document.getElementById('signin-panel');
  const authTitle = document.getElementById('auth-title');

  // Handle Google OAuth query parameter errors
  const params = new URLSearchParams(window.location.search);
  const error = params.get('error');
  if (error) {
    if (error === 'invalid_domain') {
      alert("Access Denied: Only official university emails ending with @iilm.edu are permitted to sign up or sign in!");
    } else if (error === 'google_auth_failed') {
      alert("Google authentication failed. Please try again.");
    } else if (error === 'no_user_info') {
      alert("Could not retrieve profile information from Google.");
    }
    // Clean query parameters from URL
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  document.querySelectorAll('.auth-form form').forEach(form => {
    form.addEventListener('submit', async function (e) {
      e.preventDefault();

      const endpoint = '/auth/login';
      const payload = {
        email: document.getElementById('signin-email').value,
        password: document.getElementById('signin-password').value
      };

      const btn = this.querySelector('button[type="submit"]');
      const originalText = btn.innerHTML;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
      btn.disabled = true;

      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await response.json();

        if (response.ok) {
          window.location.href = data.redirect || '/dashboard';
        } else {
          alert(data.error || "Authentication failed");
          btn.innerHTML = originalText;
          btn.disabled = false;
        }
      } catch (err) {
        alert("Server error.");
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    });
  });
});