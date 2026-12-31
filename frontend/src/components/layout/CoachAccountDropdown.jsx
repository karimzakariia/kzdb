import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Settings, Users, LogOut, ChevronDown } from 'lucide-react';
import { getStoredCoachConfig } from '../../utils/themeAndCoachConfig';
import { API_BASE } from '../../config/api';
import { clearCsrfToken } from '../../utils/csrfToken';
import { confirmNavigation } from '../../pages/CoachEditor/hooks/useUnsavedGuard.js';

export default function CoachAccountDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [coachConfig, setCoachConfig] = useState(getStoredCoachConfig());
  const dropdownRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    const handleConfigUpdate = (e) => {
      if (e.detail) {
        setCoachConfig(e.detail);
      }
    };
    window.addEventListener('z-coach-config-updated', handleConfigUpdate);

    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('z-coach-config-updated', handleConfigUpdate);
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleLogout = async () => {
    if (!confirmNavigation()) return;
    // Pre-launch item 4: logout must reach the server so it clears the
    // session cookie AND the /zc gate cookie. Clearing localStorage
    // alone left the gate cookie alive for 12 hours, so the client
    // login page kept showing the coach form after logout. Await the
    // call before navigating; leave anyway if the network fails.
    try {
      await fetch(`${API_BASE}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // Offline: local session is still dropped below.
    } finally {
      // Every key that can restore a session, including a client preview's.
      [
        'token', 'user', 'z_auth_token', 'z_coach_user',
        'kz_client_token', 'kz_client_code', 'kz_client_phone', 'kz_client_name',
      ].forEach((key) => localStorage.removeItem(key));
      clearCsrfToken();
      setIsOpen(false);
      navigate('/login');
    }
  };

  return (
    <div style={{ position: 'relative' }} ref={dropdownRef} dir="rtl">
      {/* 32px Interactive Trigger Pill */}
      <button
        type="button"
        className="z-account-trigger"
        onClick={() => setIsOpen(!isOpen)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '3px 12px 3px 6px',
          height: '34px',
          background: isOpen ? '#FFFFFF' : '#FFFFFF',
          border: isOpen ? '1px solid #673DE6' : '1px solid #D0D5DD',
          borderRadius: '9999px',
          cursor: 'pointer',
          transition: 'all 0.15s ease',
          outline: 'none',
          boxSizing: 'border-box'
        }}
        title="قائمة الحساب"
      >
        <div
          style={{
            width: '24px',
            height: '24px',
            borderRadius: '50%',
            background: coachConfig?.primaryColor || '#0F172A',
            color: '#FFFFFF',
            fontWeight: 800,
            fontSize: '11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}
        >
          {((coachConfig?.coachName || 'K').trim().charAt(0) || 'K').toUpperCase()}
        </div>
        <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', whiteSpace: 'nowrap' }}>
          {coachConfig?.coachName || 'Karim Zakaria'}
        </span>
        <ChevronDown 
          size={13} 
          color="#94A3B8" 
          style={{ 
            transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)', 
            transition: 'transform 0.2s ease',
            marginRight: '2px'
          }} 
        />
      </button>

      {/* Popover Menu */}
      {isOpen && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 'calc(100% + 8px)',
            width: '210px',
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '24px',
            boxShadow: '0 12px 32px rgba(15, 23, 42, 0.12), 0 4px 12px rgba(15, 23, 42, 0.04)',
            padding: '6px',
            zIndex: 1100
          }}
        >
          {/* Menu Items */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <Link
              to="/customers"
              onClick={() => setIsOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 8px',
                borderRadius: '9999px',
                color: '#334155',
                fontSize: '12px',
                fontWeight: 600,
                textDecoration: 'none',
                transition: 'background 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F1F5F9')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <Users size={14} color="#64748B" />
              <span>إدارة المشتركين (CRM)</span>
            </Link>

            <Link
              to="/master-settings"
              onClick={() => setIsOpen(false)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 8px',
                borderRadius: '9999px',
                color: '#334155',
                fontSize: '12px',
                fontWeight: 600,
                textDecoration: 'none',
                transition: 'background 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F1F5F9')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <Settings size={14} color="#64748B" />
              <span>إعدادات النظام العامة</span>
            </Link>

            <div style={{ height: '1px', background: '#E2E8F0', margin: '3px 0' }} />

            <button
              type="button"
              onClick={handleLogout}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '7px 8px',
                borderRadius: '9999px',
                color: '#DC2626',
                fontSize: '12px',
                fontWeight: 700,
                background: 'transparent',
                border: 'none',
                width: '100%',
                cursor: 'pointer',
                textAlign: 'right',
                transition: 'background 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#FEF2F2')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <LogOut size={14} color="#DC2626" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
