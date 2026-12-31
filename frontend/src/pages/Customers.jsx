import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Users,
  Plus,
  Clock,
  MessageCircle,
  Download,
  ExternalLink,
  X,
  ChevronDown,
  Check,
  RotateCw,
  Filter,
  Target,
  Pencil
} from 'lucide-react';
import { API_BASE } from '../config/api';
import AdminLayout from '../components/layout/AdminLayout';
import WhatsAppModal from '../components/modals/WhatsAppModal';
import FlexibleRenewalModal from '../components/modals/FlexibleRenewalModal';
import NewClientQuickModal from '../components/modals/NewClientQuickModal';
import { ClientCodeBadge, ClientPackageBadge, getClientTier } from '../utils/tierBadgeHelper';
import { arabicSearchMatch } from '../utils/searchUtils';
import { resolveCardioSessionsLabel } from '../utils/clientCardioLabel';
import { extractClientFastingProfile } from '../utils/seasonalFastingRadar';
import ClientSlideOverDrawer from '../components/customers/ClientSlideOverDrawer';
import { TableSearch } from '@/shared/components/table-search';
import { TierFilter } from '@/shared/components/tier-filter';
import { RefreshButton } from '@/shared/components/refresh-button';

export default function Customers() {
  const [searchParams] = useSearchParams();
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isNewClientModalOpen, setIsNewClientModalOpen] = useState(false);
  const [selectedDrawerClient, setSelectedDrawerClient] = useState(null);
  const searchInputRef = useRef(null);

  // Filters State
  const [searchTerm, setSearchTerm] = useState('');
  const [tierFilter, setTierFilter] = useState('ALL'); // 'ALL' | 'MAX' | 'ELITE'
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'FROZEN'
  const [goalFilter, setGoalFilter] = useState('ALL'); // 'ALL' | 'FAT_LOSS' | 'MUSCLE_GAIN' | 'RECOMP' | 'HEALTH'
  const [quickOpFilter, setQuickOpFilter] = useState('ALL'); // 'ALL' | 'NEEDS_FIRST_PLAN' | 'PENDING_CHECKIN' | 'EXPIRING_SOON' | 'FROZEN'
  
  // Dropdown UI States (Zero Native Dropdowns / Zero Sharp Corners)
  const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false);
  const [isGoalDropdownOpen, setIsGoalDropdownOpen] = useState(false);
  const statusDropdownRef = useRef(null);
  const goalDropdownRef = useRef(null);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Modals & Actions State
  const [whatsappModalClient, setWhatsappModalClient] = useState(null);
  const [whatsappModalTemplate, setWhatsappModalTemplate] = useState(null);
  const [whatsappModalCustomText, setWhatsappModalCustomText] = useState(null);
  const [renewalModalClient, setRenewalModalClient] = useState(null);
  const [freezingClientId, setFreezingClientId] = useState(null);

  // Inline rename (edit-name control next to the client name). One row
  // edits at a time; the list updates in place after a successful save.
  const [editingClientId, setEditingClientId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renamingClientId, setRenamingClientId] = useState(null);

  // Fetch Clients Data
  const fetchClients = async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('token') || localStorage.getItem('coach_token') || localStorage.getItem('admin_token');
      const res = await fetch(`${API_BASE}/api/v1/clients`, {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });
      const data = await res.json();
      if (data.clients) setClients(data.clients);
    } catch (e) {
      console.error('fetchClients error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchClients();
    // B30 (C36): the clients list — and the "ينتظر مراجعة متابعة" count
    // built from it — is fetched once on mount. When the coach comes
    // back to this tab after a check-in was submitted or approved
    // elsewhere, refresh it so the count matches the live queue instead
    // of the stale mount (the retest saw 0 here while the queue was 1).
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchClients();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Handle Outside Click for Custom Curved Dropdowns
  useEffect(() => {
    function handleClickOutside(e) {
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(e.target)) {
        setIsStatusDropdownOpen(false);
      }
      if (goalDropdownRef.current && !goalDropdownRef.current.contains(e.target)) {
        setIsGoalDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Handle URL query parameters (code, search)
  useEffect(() => {
    const codeParam = searchParams.get('code') || searchParams.get('id') || searchParams.get('client_code');
    const searchParam = searchParams.get('search') || searchParams.get('q');

    if (searchParam) {
      setSearchTerm(searchParam);
    }

    if (codeParam && clients.length > 0) {
      const cleanParam = String(codeParam).replace(/^#+/, '').replace(/^client[-_]?/i, '').toLowerCase();
      const matched = clients.find(c => {
        const cCode = String(c.client_code || c.id || '').replace(/^#+/, '').replace(/^client[-_]?/i, '').toLowerCase();
        return cCode === cleanParam || String(c.id).toLowerCase() === cleanParam;
      });
      if (matched) {
        setSelectedDrawerClient(matched);
      }
    }
  }, [searchParams, clients]);

  // Export to CSV
  const exportClientsToCSV = () => {
    if (!clients || clients.length === 0) {
      alert('لا توجد بيانات مشتركين لتصديرها حالياً.');
      return;
    }

    const headers = ['الكود', 'الاسم بالكامل', 'رقم الهاتف', 'الباقة', 'حالة الاشتراك', 'تاريخ البدء', 'تاريخ الانتهاء', 'الأيام المتبقية'];
    const rows = clients.map(c => [
      c.client_code || c.id,
      `"${(c.full_name || c.name || '').replace(/"/g, '""')}"`,
      `"${c.phone_number || ''}"`,
      c.subscription_package || c.package || 'ELITE',
      c.subscription_status || c.status || 'ACTIVE',
      c.subscription_start_date ? new Date(c.subscription_start_date).toLocaleDateString('en-CA') : '',
      c.subscription_end_date ? new Date(c.subscription_end_date).toLocaleDateString('en-CA') : '',
      c.days_remaining ?? ''
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Z_Coaching_Clients_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Toggle Subscription Freeze
  const handleToggleFreeze = async (client) => {
    const isCurrentlyFrozen = client.subscription_status === 'FROZEN';
    const targetStatus = isCurrentlyFrozen ? 'ACTIVE' : 'FROZEN';
    const confirmMsg = isCurrentlyFrozen 
      ? `هل ترغب في استئناف اشتراك المشترك (${client.full_name || client.name}) وإضافة أيام التجميد لتاريخ الانتهاء الجديد؟`
      : `هل ترغب في تجميد اشتراك المشترك (${client.full_name || client.name}) مؤقتاً؟`;

    if (!window.confirm(confirmMsg)) return;

    try {
      setFreezingClientId(client.id);
      const res = await fetch(`${API_BASE}/api/v1/coach/toggle-freeze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: client.client_code || client.id,
          status: targetStatus
        })
      });
      const data = await res.json();
      if (data.success) {
        if (selectedDrawerClient && (selectedDrawerClient.id === client.id || selectedDrawerClient.client_code === client.client_code)) {
          setSelectedDrawerClient(prev => prev ? ({ ...prev, subscription_status: targetStatus }) : null);
        }
        fetchClients();
      } else {
        alert(data.message || 'حدث خطأ أثناء تعديل حالة التجميد');
      }
    } catch (err) {
      console.error('Toggle freeze error:', err);
      alert('تعذر الاتصال بالخادم لتعديل حالة التجميد');
    } finally {
      setFreezingClientId(null);
    }
  };

  // Inline rename: open the editor for one client row.
  const startRename = (client) => {
    setEditingClientId(client.id);
    setEditingName(client.full_name || client.name || '');
    setRenameError('');
  };

  const cancelRename = () => {
    setEditingClientId(null);
    setEditingName('');
    setRenameError('');
  };

  // Save the new name through the EXISTING admin endpoint
  // POST /api/v1/coach/update-client with the internal user id
  // (client.id — never the client_code). Empty names are rejected
  // client-side and never sent. On success the list updates in place.
  const saveRename = async (client) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setRenameError('اكتب اسم المشترك الأول');
      return;
    }
    if (trimmed === (client.full_name || client.name || '')) {
      cancelRename();
      return;
    }
    try {
      setRenamingClientId(client.id);
      setRenameError('');
      const token = localStorage.getItem('token') || localStorage.getItem('coach_token') || localStorage.getItem('admin_token');
      const res = await fetch(`${API_BASE}/api/v1/coach/update-client`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ client_id: client.id, full_name: trimmed })
      });
      const data = await res.json();
      if (data.success) {
        setClients(prev => prev.map(c => (c.id === client.id ? { ...c, full_name: trimmed } : c)));
        if (selectedDrawerClient && selectedDrawerClient.id === client.id) {
          setSelectedDrawerClient(prev => (prev ? { ...prev, full_name: trimmed } : null));
        }
        cancelRename();
      } else {
        setRenameError(data.message || 'تعذّر حفظ الاسم، حاول مرة أخرى');
      }
    } catch (err) {
      console.error('Rename client error:', err);
      setRenameError('تعذّر الاتصال بالخادم لحفظ الاسم');
    } finally {
      setRenamingClientId(null);
    }
  };

  // Filter Clients
  const filteredClients = clients.filter(client => {
    const term = searchTerm.trim().toLowerCase().replace(/^#+/, '');
    const cleanClientCode = String(client.client_code || client.id || '').replace(/^#+/, '').replace(/^client[-_]?/i, '');
    const termCode = term.replace(/^client[-_]?/i, '');

    // 1. Goal Filter
    // B29 (P3 / C4): the filter matches the canonical goal wording the
    // backend now spells. The fat-loss check uses the full label on
    // purpose: the recomposition label also starts with "نزول دهون"
    // but never contains "نزول دهون ووزن".
    if (goalFilter !== 'ALL') {
      const g = String(client.plan_summary?.cleanGoal || client.goal || '').toLowerCase();
      if (goalFilter === 'FAT_LOSS' && !g.includes('نزول دهون ووزن')) return false;
      if (goalFilter === 'MUSCLE_GAIN' && !g.includes('زيادة عضل ووزن')) return false;
      if (goalFilter === 'RECOMP' && !g.includes('شد وبناء عضل')) return false;
      if (goalFilter === 'HEALTH' && !g.includes('صحة') && !g.includes('لياقة')) return false;
    }

    // 2. Status Filter
    if (statusFilter !== 'ALL') {
      const rawStatus = String(client.subscription_status || client.status || 'ACTIVE').toUpperCase();
      if (statusFilter === 'ACTIVE' && rawStatus !== 'ACTIVE') return false;
      if (statusFilter === 'EXPIRING_SOON' && rawStatus !== 'EXPIRING_SOON') return false;
      if (statusFilter === 'EXPIRED' && rawStatus !== 'EXPIRED') return false;
      if (statusFilter === 'FROZEN' && rawStatus !== 'FROZEN') return false;
    }

    // 2.b Operational Quick Filter (1-Click Coach Queue Filter)
    if (quickOpFilter !== 'ALL') {
      const rawStatus = String(client.subscription_status || client.status || 'ACTIVE').toUpperCase();
      if (quickOpFilter === 'NEEDS_FIRST_PLAN' && !client.needs_first_plan) return false;
      if (quickOpFilter === 'PENDING_CHECKIN' && !client.has_pending_checkin) return false;
      if (quickOpFilter === 'EXPIRING_SOON' && rawStatus !== 'EXPIRING_SOON') return false;
      if (quickOpFilter === 'FROZEN' && rawStatus !== 'FROZEN') return false;
    }

    // 3. Search Matching
    let matchesSearch = true;
    if (term) {
      if (/^\d+$/.test(termCode)) {
        matchesSearch = cleanClientCode === termCode ||
          (term.length >= 4 && client.phone_number && client.phone_number.includes(term)) ||
          arabicSearchMatch(client.full_name, term);
      } else {
        matchesSearch = arabicSearchMatch(client.full_name, term) ||
          cleanClientCode === termCode ||
          (client.phone_number && client.phone_number.includes(term)) ||
          (client.plan_summary?.cleanGoal && arabicSearchMatch(client.plan_summary.cleanGoal, term)) ||
          (client.plan_summary?.trainingSplit && arabicSearchMatch(client.plan_summary.trainingSplit, term));
      }
    }

    // 4. Package Tier Filter
    const resolvedTier = getClientTier(client);
    if (tierFilter === 'MAX' && resolvedTier !== 'MAX') return false;
    if (tierFilter === 'ELITE' && resolvedTier !== 'ELITE') return false;

    return matchesSearch;
  });

  // Reset pagination on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, tierFilter, statusFilter, goalFilter, quickOpFilter, pageSize]);

  const totalPages = Math.ceil(filteredClients.length / pageSize) || 1;
  const paginatedClients = filteredClients.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Keyboard Shortcuts
  useEffect(() => {
    function handleKeyDown(e) {
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) {
        if (e.key === 'Escape') {
          if (searchTerm) setSearchTerm('');
          else e.target.blur();
        }
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (searchTerm) setSearchTerm('');
        if (isStatusDropdownOpen) setIsStatusDropdownOpen(false);
        if (isGoalDropdownOpen) setIsGoalDropdownOpen(false);
        if (selectedDrawerClient) setSelectedDrawerClient(null);
        if (whatsappModalClient) setWhatsappModalClient(null);
        if (renewalModalClient) setRenewalModalClient(null);
        if (isNewClientModalOpen) setIsNewClientModalOpen(false);
      } else if (e.key === '1') {
        setTierFilter('ALL');
      } else if (e.key === '2') {
        setTierFilter('MAX');
      } else if (e.key === '3') {
        setTierFilter('ELITE');
      } else if (e.key === '[') {
        setCurrentPage(p => Math.max(1, p - 1));
      } else if (e.key === ']') {
        setCurrentPage(p => Math.min(totalPages, p + 1));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [searchTerm, isStatusDropdownOpen, isGoalDropdownOpen, selectedDrawerClient, whatsappModalClient, renewalModalClient, isNewClientModalOpen, totalPages]);

  // Aggregate Counters for Filters
  const maxCount = clients.filter(c => getClientTier(c) === 'MAX').length;
  const eliteCount = clients.length - maxCount;
  const activeCount = clients.filter(c => (c.subscription_status || c.status) === 'ACTIVE').length;
  const expiringSoonCount = clients.filter(c => (c.subscription_status || c.status) === 'EXPIRING_SOON').length;
  const expiredCount = clients.filter(c => (c.subscription_status || c.status) === 'EXPIRED').length;
  const frozenCount = clients.filter(c => (c.subscription_status || c.status) === 'FROZEN').length;
  const needsFirstPlanCount = clients.filter(c => Boolean(c.needs_first_plan)).length;
  const pendingCheckinCount = clients.filter(c => Boolean(c.has_pending_checkin)).length;

  const fatLossCount = clients.filter(c => (c.plan_summary?.cleanGoal || '').includes('نزول دهون ووزن')).length;
  const muscleGainCount = clients.filter(c => (c.plan_summary?.cleanGoal || '').includes('زيادة عضل ووزن')).length;
  const recompCount = clients.filter(c => (c.plan_summary?.cleanGoal || '').includes('شد وبناء عضل')).length;
  const healthCount = clients.filter(c => (c.plan_summary?.cleanGoal || '').includes('صحة') || (c.plan_summary?.cleanGoal || '').includes('لياقة')).length;

  const STATUS_OPTIONS = [
    { id: 'ALL', label: 'كافة الحالات', count: clients.length },
    { id: 'ACTIVE', label: 'الاشتراكات السارية', count: activeCount },
    { id: 'EXPIRING_SOON', label: 'أوشكت على الانتهاء', count: expiringSoonCount },
    { id: 'EXPIRED', label: 'المنتهية', count: expiredCount },
    { id: 'FROZEN', label: 'المجمدة مؤقتاً', count: frozenCount },
  ];

  const GOAL_OPTIONS = [
    { id: 'ALL', label: 'كافة الأهداف الرياضية', count: clients.length },
    { id: 'FAT_LOSS', label: 'نزول دهون ووزن', count: fatLossCount },
    { id: 'MUSCLE_GAIN', label: 'زيادة عضل ووزن', count: muscleGainCount },
    { id: 'RECOMP', label: 'نزول دهون مع شد وبناء عضل', count: recompCount },
    { id: 'HEALTH', label: 'صحة عامة ولياقة', count: healthCount },
  ];

  const hasActiveFilters = Boolean(searchTerm.trim() || tierFilter !== 'ALL' || statusFilter !== 'ALL' || goalFilter !== 'ALL' || quickOpFilter !== 'ALL');

  const resetAllFilters = () => {
    setSearchTerm('');
    setTierFilter('ALL');
    setStatusFilter('ALL');
    setGoalFilter('ALL');
    setQuickOpFilter('ALL');
  };

  return (
    <AdminLayout onOpenNewClient={() => setIsNewClientModalOpen(true)}>
      <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: '20px', fontFamily: "'Cairo', sans-serif" }}>
        
        {/* 1. Hostinger Header Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: '#111827', letterSpacing: '-0.02em' }}>
              إدارة المشتركين
            </h1>
            <p style={{ margin: 0, fontSize: '13px', color: '#667085', fontWeight: 500 }}>
              متابعة حسابات المشتركين، الباقات المعتمدة، الاشتراكات السارية، وإجراء المتابعات الفورية
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <RefreshButton onClick={fetchClients} loading={loading} title="تحديث قائمة المشتركين" />

            <button
              type="button"
              onClick={exportClientsToCSV}
              style={{
                height: '34px',
                padding: '0 14px',
                borderRadius: '12px',
                border: '1px solid #D0D5DD',
                background: '#FFFFFF',
                color: '#344054',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                transition: 'all 0.15s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = '#F9FAFB';
                e.currentTarget.style.borderColor = '#CBD5E1';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = '#FFFFFF';
                e.currentTarget.style.borderColor = '#D0D5DD';
              }}
              title="تصدير جدول المشتركين بترميز عربي متوافق مع Excel"
            >
              <Download size={14} color="#027A48" />
              <span>تصدير Excel / CSV</span>
            </button>

            <button
              type="button"
              onClick={() => setIsNewClientModalOpen(true)}
              style={{
                height: '36px',
                padding: '0 18px',
                fontSize: '12.5px',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                borderRadius: '12px',
                background: '#673DE6',
                color: '#FFFFFF',
                border: 'none',
                cursor: 'pointer',
                boxShadow: '0 1px 3px rgba(103, 61, 230, 0.25)',
                transition: 'all 0.15s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = '#5025D1';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = '#673DE6';
                e.currentTarget.style.transform = 'none';
              }}
            >
              <Plus size={15} strokeWidth={2.2} />
              <span>إضافة مشترك جديد</span>
            </button>
          </div>
        </div>

        {/* شريط فلاتر التشغيل السريعة بنقرة واحدة (1-Click Coach Operational Queue Filters) */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          background: '#FFFFFF',
          border: '1px solid #EAECF0',
          borderRadius: '12px',
          padding: '8px 12px',
          boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)'
        }}>
          <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#475467', marginLeft: '4px' }}>
            فلاتر التشغيل السريعة:
          </span>
          {[
            { id: 'ALL', label: 'الكل', count: clients.length },
            { id: 'NEEDS_FIRST_PLAN', label: 'ينتظر خطة أولى', count: needsFirstPlanCount },
            { id: 'PENDING_CHECKIN', label: 'ينتظر مراجعة متابعة', count: pendingCheckinCount },
            { id: 'EXPIRING_SOON', label: 'ينتهي خلال 7 أيام', count: expiringSoonCount },
            { id: 'FROZEN', label: 'مجمد مؤقتاً', count: frozenCount }
          ].map(pill => {
            const active = quickOpFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setQuickOpFilter(pill.id)}
                style={{
                  height: '30px',
                  padding: '0 12px',
                  borderRadius: '9999px',
                  border: active ? '1px solid #673DE6' : '1px solid #E2E8F0',
                  background: active ? '#F4F0FD' : '#F8FAFC',
                  color: active ? '#673DE6' : '#344054',
                  fontSize: '11.5px',
                  fontWeight: active ? 800 : 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease'
                }}
              >
                <span>{pill.label}</span>
                <span style={{
                  fontSize: '10.5px',
                  fontWeight: 800,
                  padding: '1px 6px',
                  borderRadius: '9999px',
                  background: active ? '#673DE6' : '#E2E8F0',
                  color: active ? '#FFFFFF' : '#475467',
                  fontFamily: 'JetBrains Mono, Cairo'
                }}>
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 2. Main Data Card — Unified Hostinger Data Table Card */}
        <div style={{
          background: '#FFFFFF',
          border: '1px solid #EAECF0',
          borderRadius: '24px',
          boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}>
          
          {/* Top Filter & Search Toolbar */}
          <div style={{
            padding: '14px 18px',
            borderBottom: '1px solid #EAECF0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            background: '#FFFFFF'
          }}>
            
            {/* Right: Search + Filter Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: 1, minWidth: '320px' }}>
              
              {/* Unified Hostinger Search Box */}
              <TableSearch
                value={searchTerm}
                onChange={setSearchTerm}
                inputRef={searchInputRef}
                placeholder="بحث بالاسم، الكود (#101)، الهاتف... (/)"
                width="280px"
              />

              {/* Tier Segmented Pills */}
              <TierFilter
                value={tierFilter}
                onChange={setTierFilter}
                counts={{ ALL: clients.length, MAX: maxCount, ELITE: eliteCount }}
              />

              {/* Status Filter Custom Curved Dropdown */}
              <div ref={statusDropdownRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setIsStatusDropdownOpen(!isStatusDropdownOpen)}
                  style={{
                    height: '34px',
                    padding: '0 14px',
                    borderRadius: '9999px',
                    border: '1px solid #D0D5DD',
                    background: statusFilter !== 'ALL' ? '#F4F0FD' : '#FFFFFF',
                    color: statusFilter !== 'ALL' ? '#673DE6' : '#344054',
                    fontSize: '12px',
                    fontWeight: statusFilter !== 'ALL' ? 700 : 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                    transition: 'all 0.15s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (statusFilter === 'ALL') e.currentTarget.style.background = '#F9FAFB';
                  }}
                  onMouseLeave={(e) => {
                    if (statusFilter === 'ALL') e.currentTarget.style.background = '#FFFFFF';
                  }}
                >
                  <Filter size={12} color={statusFilter !== 'ALL' ? '#673DE6' : '#667085'} />
                  <span>{STATUS_OPTIONS.find(o => o.id === statusFilter)?.label || 'حالة الاشتراك'}</span>
                  <ChevronDown size={12} color={statusFilter !== 'ALL' ? '#673DE6' : '#667085'} />
                </button>

                {isStatusDropdownOpen && (
                  <div style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    right: 0,
                    width: '190px',
                    background: '#FFFFFF',
                    borderRadius: '20px',
                    border: '1px solid #EAECF0',
                    boxShadow: '0 10px 25px -4px rgba(16, 24, 40, 0.12)',
                    padding: '6px',
                    zIndex: 50,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px'
                  }}>
                    {STATUS_OPTIONS.map(opt => {
                      const isSelected = statusFilter === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setStatusFilter(opt.id);
                            setIsStatusDropdownOpen(false);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            width: '100%',
                            padding: '8px 10px',
                            borderRadius: '9999px',
                            border: 'none',
                            background: isSelected ? '#F4F0FD' : 'transparent',
                            color: isSelected ? '#673DE6' : '#344054',
                            fontSize: '12px',
                            fontWeight: isSelected ? 700 : 500,
                            cursor: 'pointer',
                            textAlign: 'right',
                            transition: 'background 0.12s ease'
                          }}
                          onMouseEnter={(e) => {
                            if (!isSelected) e.currentTarget.style.background = '#F9FAFB';
                          }}
                          onMouseLeave={(e) => {
                            if (!isSelected) e.currentTarget.style.background = 'transparent';
                          }}
                        >
                          <span>{opt.label}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '11px', color: isSelected ? '#673DE6' : '#98A2B3', fontWeight: 600 }}>
                              ({opt.count})
                            </span>
                            {isSelected && <Check size={13} color="#673DE6" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Goal Filter Custom Curved Dropdown */}
              <div ref={goalDropdownRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setIsGoalDropdownOpen(!isGoalDropdownOpen)}
                  style={{
                    height: '34px',
                    padding: '0 14px',
                    borderRadius: '9999px',
                    border: '1px solid #D0D5DD',
                    background: goalFilter !== 'ALL' ? '#F4F0FD' : '#FFFFFF',
                    color: goalFilter !== 'ALL' ? '#673DE6' : '#344054',
                    fontSize: '12px',
                    fontWeight: goalFilter !== 'ALL' ? 700 : 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                    transition: 'all 0.15s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (goalFilter === 'ALL') e.currentTarget.style.background = '#F9FAFB';
                  }}
                  onMouseLeave={(e) => {
                    if (goalFilter === 'ALL') e.currentTarget.style.background = '#FFFFFF';
                  }}
                >
                  <Target size={12} color={goalFilter !== 'ALL' ? '#673DE6' : '#667085'} />
                  <span>{GOAL_OPTIONS.find(o => o.id === goalFilter)?.label || 'الهدف الرياضي'}</span>
                  <ChevronDown size={12} color={goalFilter !== 'ALL' ? '#673DE6' : '#667085'} />
                </button>

                {isGoalDropdownOpen && (
                  <div style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    right: 0,
                    width: '195px',
                    background: '#FFFFFF',
                    borderRadius: '20px',
                    border: '1px solid #EAECF0',
                    boxShadow: '0 10px 25px -4px rgba(16, 24, 40, 0.12)',
                    padding: '6px',
                    zIndex: 50,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px'
                  }}>
                    {GOAL_OPTIONS.map(opt => {
                      const isSelected = goalFilter === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setGoalFilter(opt.id);
                            setIsGoalDropdownOpen(false);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            width: '100%',
                            padding: '8px 10px',
                            borderRadius: '9999px',
                            border: 'none',
                            background: isSelected ? '#F4F0FD' : 'transparent',
                            color: isSelected ? '#673DE6' : '#344054',
                            fontSize: '12px',
                            fontWeight: isSelected ? 700 : 500,
                            cursor: 'pointer',
                            textAlign: 'right',
                            transition: 'background 0.12s ease'
                          }}
                          onMouseEnter={(e) => {
                            if (!isSelected) e.currentTarget.style.background = '#F9FAFB';
                          }}
                          onMouseLeave={(e) => {
                            if (!isSelected) e.currentTarget.style.background = 'transparent';
                          }}
                        >
                          <span>{opt.label}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '11px', color: isSelected ? '#673DE6' : '#98A2B3', fontWeight: 600 }}>
                              ({opt.count})
                            </span>
                            {isSelected && <Check size={13} color="#673DE6" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Reset Filters Button */}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  style={{
                    height: '34px',
                    padding: '0 14px',
                    borderRadius: '9999px',
                    border: '1px solid #EAECF0',
                    background: '#F9FAFB',
                    color: '#667085',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    transition: 'color 0.12s ease'
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = '#B42318')}
                  onMouseLeave={(e) => (e.currentTarget.style.color = '#667085')}
                >
                  <X size={13} />
                  <span>إعادة ضبط</span>
                </button>
              )}
            </div>

            {/* Left: Summary Count */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '12.5px', color: '#667085', fontWeight: 500 }}>
                عرض <strong style={{ color: '#111827', fontWeight: 700 }}>{filteredClients.length}</strong> من أصل <strong style={{ color: '#111827', fontWeight: 700 }}>{clients.length}</strong> مشترك
              </span>
            </div>
          </div>

          {/* Table Container */}
          {loading ? (
            <div style={{
              padding: '60px 20px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '12px'
            }}>
              <RotateCw size={24} className="animate-spin" color="#673DE6" />
              <span style={{ fontSize: '13px', color: '#667085', fontWeight: 600 }}>
                جاري تحميل قائمة المشتركين...
              </span>
            </div>
          ) : filteredClients.length === 0 ? (
            <div style={{
              padding: '48px 20px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center'
            }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '10px',
                background: '#F2F4F7',
                color: '#475467',
                border: '1px solid #EAECF0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 12px auto'
              }}>
                <Users size={20} strokeWidth={1.8} />
              </div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#111827', marginBottom: '4px' }}>
                لا يوجد مشتركون مطابقون
              </div>
              <p style={{ fontSize: '12.5px', color: '#667085', margin: '0 0 14px 0', maxWidth: '420px', lineHeight: 1.5 }}>
                {hasActiveFilters 
                  ? 'لم يتم العثور على أي مشترك يطابق معايير الفلترة أو البحث المحددة.' 
                  : 'لم يتم تسجيل أي مشتركين في النظام حتى الآن.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  style={{
                    height: '32px',
                    padding: '0 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    borderRadius: '9999px',
                    background: '#FFFFFF',
                    border: '1px solid #D0D5DD',
                    color: '#344054',
                    cursor: 'pointer',
                    boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)'
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = '#F9FAFB';
                    e.currentTarget.style.borderColor = '#CBD5E1';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = '#FFFFFF';
                    e.currentTarget.style.borderColor = '#D0D5DD';
                  }}
                >
                  مسح الفلاتر والبحث
                </button>
              )}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: '#F9FAFB', borderBottom: '1px solid #EAECF0', color: '#475467', fontWeight: 700, fontSize: '11.5px' }}>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '65px', whiteSpace: 'nowrap' }}>الكود</th>
                    <th style={{ padding: '9px 12px', textAlign: 'right', minWidth: '155px' }}>المشترك</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '135px', whiteSpace: 'nowrap' }}>الهدف الرياضي</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '125px', whiteSpace: 'nowrap' }}>التدريب</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '125px', whiteSpace: 'nowrap' }}>التغذية</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '110px', whiteSpace: 'nowrap' }}>الكارديو</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '135px', whiteSpace: 'nowrap' }}>الاشتراك والصلاحية</th>
                    <th style={{ padding: '9px 12px', textAlign: 'center', width: '205px', whiteSpace: 'nowrap' }}>إجراءات المشترك</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedClients.map((client) => {
                    const cleanCode = String(client.client_code || client.id).replace(/^client[-_]?/i, '');
                    const fasting = extractClientFastingProfile(client);
                    const rawStatus = String(client.subscription_status || client.status || 'ACTIVE').toUpperCase();
                    const daysRemaining = client.days_remaining;

                    return (
                      <tr 
                        key={client.id} 
                        style={{ borderBottom: '1px solid #F2F4F7', transition: 'background 0.12s ease' }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = '#F9FAFB')}
                        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                      >
                        {/* 1. Client Code */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <span
                            onClick={() => setSelectedDrawerClient(client)}
                            style={{ cursor: 'pointer', display: 'inline-block' }}
                            title="فتح تفاصيل المشترك"
                          >
                            <ClientCodeBadge item={client} />
                          </span>
                        </td>

                        {/* 2. Full Name & Sub-meta */}
                        <td style={{ padding: '9px 12px', textAlign: 'right' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            {editingClientId === client.id ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <input
                                    type="text"
                                    aria-label="اسم المشترك"
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.stopPropagation();
                                        saveRename(client);
                                      } else if (e.key === 'Escape') {
                                        e.stopPropagation();
                                        cancelRename();
                                      }
                                    }}
                                    disabled={renamingClientId === client.id}
                                    autoFocus
                                    style={{
                                      height: '28px',
                                      minWidth: '120px',
                                      maxWidth: '180px',
                                      padding: '0 8px',
                                      borderRadius: '8px',
                                      border: renameError ? '1px solid #FECDCA' : '1px solid #D0D5DD',
                                      background: '#FFFFFF',
                                      color: '#111827',
                                      fontSize: '13px',
                                      fontWeight: 600,
                                      fontFamily: "'Cairo', sans-serif",
                                      outline: 'none'
                                    }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => saveRename(client)}
                                    disabled={renamingClientId === client.id}
                                    style={{
                                      height: '28px',
                                      padding: '0 10px',
                                      borderRadius: '9999px',
                                      border: '1px solid #DDD6FE',
                                      background: '#673DE6',
                                      color: '#FFFFFF',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      cursor: renamingClientId === client.id ? 'not-allowed' : 'pointer',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    حفظ
                                  </button>
                                  <button
                                    type="button"
                                    onClick={cancelRename}
                                    disabled={renamingClientId === client.id}
                                    style={{
                                      height: '28px',
                                      padding: '0 10px',
                                      borderRadius: '9999px',
                                      border: '1px solid #D0D5DD',
                                      background: '#FFFFFF',
                                      color: '#344054',
                                      fontSize: '11px',
                                      fontWeight: 600,
                                      cursor: renamingClientId === client.id ? 'not-allowed' : 'pointer',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    إلغاء
                                  </button>
                                </div>
                                {renameError && (
                                  <div role="alert" style={{ fontSize: '11px', fontWeight: 600, color: '#B42318' }}>
                                    {renameError}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <strong
                                  onClick={() => setSelectedDrawerClient(client)}
                                  style={{
                                    color: '#111827',
                                    fontSize: '13px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    transition: 'color 0.12s ease',
                                    whiteSpace: 'nowrap'
                                  }}
                                  onMouseEnter={(e) => (e.currentTarget.style.color = '#673DE6')}
                                  onMouseLeave={(e) => (e.currentTarget.style.color = '#111827')}
                                  title="فتح لوح تفاصيل المشترك"
                                >
                                  {client.full_name || client.name || 'مشترك جديد'}
                                </strong>
                                <button
                                  type="button"
                                  aria-label={`تعديل اسم ${client.full_name || client.name || 'مشترك جديد'}`}
                                  title="تعديل اسم المشترك"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startRename(client);
                                  }}
                                  style={{
                                    height: '22px',
                                    width: '22px',
                                    padding: 0,
                                    borderRadius: '9999px',
                                    border: '1px solid #EAECF0',
                                    background: '#FFFFFF',
                                    color: '#667085',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                    transition: 'all 0.15s ease'
                                  }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.background = '#F4F0FD';
                                    e.currentTarget.style.color = '#673DE6';
                                    e.currentTarget.style.borderColor = '#DDD6FE';
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.background = '#FFFFFF';
                                    e.currentTarget.style.color = '#667085';
                                    e.currentTarget.style.borderColor = '#EAECF0';
                                  }}
                                >
                                  <Pencil size={11} />
                                </button>
                              </div>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span dir="ltr" style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '11px', color: '#667085' }}>
                                {client.phone_number || '-'}
                              </span>
                              {fasting.intermittentBadge && (
                                <span style={{ fontSize: '9.5px', padding: '1px 5px', borderRadius: '9999px', background: '#E0F2FE', color: '#0284C7', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                  {fasting.intermittentBadge.shortLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 3. Fitness Goal & Medical Alert */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                            <span style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '9999px',
                              background: '#F4F0FD',
                              color: '#673DE6',
                              border: '1px solid #EDE8FA',
                              display: 'inline-block',
                              whiteSpace: 'nowrap'
                            }}>
                              {client.plan_summary?.cleanGoal || 'غير محدد'}
                            </span>
                            {client.plan_summary?.hasMedical && (
                              <span style={{
                                fontSize: '9px',
                                fontWeight: 700,
                                padding: '1px 5px',
                                borderRadius: '9999px',
                                background: '#FEF3F2',
                                color: '#B42318',
                                border: '1px solid #FECDCA',
                                display: 'inline-block',
                                whiteSpace: 'nowrap'
                              }}>
                                متابعة طبية
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 4. Training (Split & Days) */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1px' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#101828', whiteSpace: 'nowrap' }}>
                              {client.plan_summary?.trainingSplit || (client.plan_summary?.trainingDays ? 'جدول مخصص' : 'لا توجد خطة منشورة')}
                            </span>
                            <span style={{ fontSize: '10px', color: '#667085', fontWeight: 600, whiteSpace: 'nowrap' }}>
                              {client.plan_summary?.trainingDays ? `${client.plan_summary.trainingDays} أيام / أسبوع` : ''}
                            </span>
                          </div>
                        </td>

                        {/* 5. Nutrition (Calories & Protein) */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                            <strong style={{ fontSize: '11.5px', color: '#101828', fontFamily: 'JetBrains Mono, monospace', whiteSpace: 'nowrap' }}>
                              {client.plan_summary?.nutritionCalories ? `${Number(client.plan_summary.nutritionCalories).toLocaleString()} سعرة` : 'غير متوفرة'}
                            </strong>
                            <span style={{ fontSize: '9.5px', color: '#027A48', fontWeight: 700, background: '#ECFDF3', border: '1px solid #A6F4C7', padding: '1px 6px', borderRadius: '9999px', whiteSpace: 'nowrap' }}>
                              {client.plan_summary?.nutritionProtein ? `${client.plan_summary.nutritionProtein}g بروتين` : 'غير متوفر'}
                            </span>
                          </div>
                        </td>

                        {/* 6. Cardio — one shared label with the drawer (B26-B K9):
                            sessions, steps only, no cardio, or no plan yet — never "pending". */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <span style={{
                            fontSize: client.plan_summary?.cardioSessions > 0 ? '11px' : '10px',
                            fontWeight: client.plan_summary?.cardioSessions > 0 ? 700 : 600,
                            color: client.plan_summary?.cardioSessions > 0 ? '#175CD3' : '#667085',
                            background: client.plan_summary?.cardioSessions > 0 ? '#EFF8FF' : '#F8FAFC',
                            border: client.plan_summary?.cardioSessions > 0 ? '1px solid #B2DDFF' : '1px solid #E2E8F0',
                            padding: '2px 7px',
                            borderRadius: '9999px',
                            display: 'inline-block',
                            whiteSpace: 'nowrap'
                          }}>
                            {resolveCardioSessionsLabel({
                              sessions: client.plan_summary?.cardioSessions,
                              stepsTarget: client.plan_summary?.cardioStepsTarget,
                              strategy: client.plan_summary?.cardioStrategy,
                              hasPlan: client.plan_summary?.cardioHasPlan,
                            })}
                          </span>
                          {/* B37-4: the steps-upgrade review flag, stamped at
                              the new cycle (or raised on the 4-week check-in).
                              The upgrade itself stays the coach's decision. */}
                          {client.plan_summary?.cardioStepsReview?.due ? (
                            <div style={{ marginTop: '3px' }}>
                              <span
                                title={client.plan_summary.cardioStepsReview.message_ar || ''}
                                style={{
                                  fontSize: '9.5px',
                                  fontWeight: 800,
                                  color: '#B54708',
                                  background: '#FFFAEB',
                                  border: '1px solid #FEDF89',
                                  padding: '1px 6px',
                                  borderRadius: '9999px',
                                  display: 'inline-block',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                راجع ترقية الكارديو
                              </span>
                            </div>
                          ) : null}
                        </td>

                        {/* 7. Subscription Tier & Expiration Badge */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                            <ClientPackageBadge item={client} />
                            <span style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '1.5px 6px',
                              borderRadius: '9999px',
                              display: 'inline-block',
                              whiteSpace: 'nowrap',
                              background: rawStatus === 'FROZEN' ? '#F8FAFC' : rawStatus === 'EXPIRED' ? '#FEF3F2' : ((daysRemaining ?? 99) <= 7 ? '#FFFAEB' : '#ECFDF3'),
                              color: rawStatus === 'FROZEN' ? '#475467' : rawStatus === 'EXPIRED' ? '#B42318' : ((daysRemaining ?? 99) <= 7 ? '#B54708' : '#027A48'),
                              border: rawStatus === 'FROZEN' ? '1px solid #E2E8F0' : rawStatus === 'EXPIRED' ? '1px solid #FECDCA' : ((daysRemaining ?? 99) <= 7 ? '1px solid #FEDF89' : '1px solid #A6F4C7')
                            }}>
                              {rawStatus === 'FROZEN' ? 'مجمد مؤقتاً' : (rawStatus === 'EXPIRED' ? `منتهي (متأخر ${Math.abs(daysRemaining || 0)} يوم)` : ((daysRemaining ?? null) === null ? 'بدون تاريخ انتهاء' : daysRemaining === 0 ? 'ينتهي اليوم' : `باقي ${daysRemaining} يوم`))}
                            </span>
                          </div>
                        </td>

                        {/* 8. Action Buttons */}
                        <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                            {/* Program Editor (Primary Branded Action) */}
                            <a
                              href={`/coach/editor/${cleanCode}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                height: '28px',
                                padding: '0 9px',
                                borderRadius: '9999px',
                                border: '1px solid #DDD6FE',
                                background: '#F4F0FD',
                                color: '#673DE6',
                                fontSize: '11px',
                                fontWeight: 700,
                                textDecoration: 'none',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                boxShadow: '0 1px 2px rgba(103, 61, 230, 0.08)',
                                transition: 'all 0.15s ease',
                                whiteSpace: 'nowrap'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#EDE8FA';
                                e.currentTarget.style.borderColor = '#C4B5FD';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#F4F0FD';
                                e.currentTarget.style.borderColor = '#DDD6FE';
                              }}
                              title="فتح محرر الخطة التدريبية والغذائية بالكامل"
                            >
                              <span>الخطة</span>
                              <ExternalLink size={10} color="#673DE6" />
                            </a>

                            {/* Check-in Review */}
                            <a
                              href={`/coach/checkin-review?code=${cleanCode}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                height: '28px',
                                padding: '0 8px',
                                borderRadius: '9999px',
                                border: '1px solid #D0D5DD',
                                background: '#FFFFFF',
                                color: '#344054',
                                fontSize: '11px',
                                fontWeight: 600,
                                textDecoration: 'none',
                                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                transition: 'all 0.15s ease',
                                whiteSpace: 'nowrap'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#F9FAFB';
                                e.currentTarget.style.borderColor = '#CBD5E1';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#FFFFFF';
                                e.currentTarget.style.borderColor = '#D0D5DD';
                              }}
                              title="الانتقال لمراجعة التقييم الأسبوعي"
                            >
                              <span>التقييم</span>
                              <ExternalLink size={10} color="#667085" />
                            </a>

                            {/* WhatsApp */}
                            <button
                              type="button"
                              onClick={() => {
                                setWhatsappModalClient(client);
                                setWhatsappModalCustomText(null);
                                const isClientOverdue = Boolean(client.isOverdue || client.is_overdue || client.overdue);
                                if (isClientOverdue) {
                                  setWhatsappModalTemplate('rescue_overdue');
                                } else if (client.subscription_status === 'EXPIRING_SOON' || ((client.days_remaining ?? 99) <= 7)) {
                                  setWhatsappModalTemplate('renewal');
                                } else {
                                  setWhatsappModalTemplate(null);
                                }
                              }}
                              style={{
                                height: '28px',
                                width: '28px',
                                padding: 0,
                                borderRadius: '9999px',
                                border: '1px solid #D0D5DD',
                                background: '#FFFFFF',
                                color: '#027A48',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                                transition: 'all 0.15s ease'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#F9FAFB';
                                e.currentTarget.style.borderColor = '#CBD5E1';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#FFFFFF';
                                e.currentTarget.style.borderColor = '#D0D5DD';
                              }}
                              title="مركز رسائل الواتساب الذكية"
                            >
                              <MessageCircle size={13} color="#027A48" />
                            </button>

                            {/* Client Profile Drawer */}
                            <button
                              type="button"
                              onClick={() => setSelectedDrawerClient(client)}
                              style={{
                                height: '28px',
                                padding: '0 8px',
                                borderRadius: '9999px',
                                border: '1px solid #D0D5DD',
                                background: '#FFFFFF',
                                color: '#344054',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                boxShadow: '0 1px 2px rgba(16, 24, 40, 0.03)',
                                transition: 'all 0.15s ease',
                                whiteSpace: 'nowrap'
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#F9FAFB';
                                e.currentTarget.style.borderColor = '#CBD5E1';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = '#FFFFFF';
                                e.currentTarget.style.borderColor = '#D0D5DD';
                              }}
                              title="عرض تفاصيل المشترك وسجل التطور"
                            >
                              <Clock size={11} color="#667085" />
                              <span>الملف</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 3. Hostinger Data Table Pagination Footer */}
          {!loading && filteredClients.length > 0 && (
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px 18px',
              background: '#FFFFFF',
              borderTop: '1px solid #EAECF0',
              fontSize: '12px',
              color: '#475467',
              fontWeight: 500,
              flexWrap: 'wrap',
              gap: '12px'
            }}>
              {/* Record Summary */}
              <span>
                عرض المشتركين من <strong style={{ color: '#111827' }}>{(currentPage - 1) * pageSize + 1}</strong> إلى <strong style={{ color: '#111827' }}>{Math.min(currentPage * pageSize, filteredClients.length)}</strong> من أصل <strong style={{ color: '#111827' }}>{filteredClients.length}</strong> مشترك
              </span>

              {/* Pagination Controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {/* Page Size Selector */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', marginLeft: '8px' }}>
                  <span style={{ fontSize: '11.5px', color: '#667085' }}>لكل صفحة:</span>
                  {[25, 50, 100].map(sz => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setPageSize(sz)}
                      style={{
                        padding: '2px 7px',
                        borderRadius: '9999px',
                        border: '1px solid',
                        borderColor: pageSize === sz ? '#673DE6' : '#EAECF0',
                        background: pageSize === sz ? '#F4F0FD' : '#FFFFFF',
                        color: pageSize === sz ? '#673DE6' : '#475467',
                        fontSize: '11.5px',
                        fontWeight: pageSize === sz ? 700 : 500,
                        cursor: 'pointer'
                      }}
                    >
                      {sz}
                    </button>
                  ))}
                </div>

                {/* Prev Button */}
                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  style={{
                    height: '30px',
                    padding: '0 12px',
                    borderRadius: '9999px',
                    border: '1px solid #D0D5DD',
                    background: currentPage === 1 ? '#F9FAFB' : '#FFFFFF',
                    color: currentPage === 1 ? '#98A2B3' : '#344054',
                    cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                    fontWeight: 600,
                    fontSize: '12px',
                    boxShadow: currentPage === 1 ? 'none' : '0 1px 2px rgba(16, 24, 40, 0.03)',
                    transition: 'all 0.15s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (currentPage !== 1) e.currentTarget.style.background = '#F9FAFB';
                  }}
                  onMouseLeave={(e) => {
                    if (currentPage !== 1) e.currentTarget.style.background = '#FFFFFF';
                  }}
                >
                  السابق
                </button>

                {/* Page Indicator */}
                <span style={{ padding: '0 6px', color: '#111827', fontWeight: 600, fontSize: '12px' }}>
                  صفحة {currentPage} من {totalPages}
                </span>

                {/* Next Button */}
                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  style={{
                    height: '30px',
                    padding: '0 12px',
                    borderRadius: '9999px',
                    border: '1px solid #D0D5DD',
                    background: currentPage === totalPages ? '#F9FAFB' : '#FFFFFF',
                    color: currentPage === totalPages ? '#98A2B3' : '#344054',
                    cursor: currentPage === totalPages ? 'not-allowed' : 'pointer',
                    fontWeight: 600,
                    fontSize: '12px',
                    boxShadow: currentPage === totalPages ? 'none' : '0 1px 2px rgba(16, 24, 40, 0.03)',
                    transition: 'all 0.15s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (currentPage !== totalPages) e.currentTarget.style.background = '#F9FAFB';
                  }}
                  onMouseLeave={(e) => {
                    if (currentPage !== totalPages) e.currentTarget.style.background = '#FFFFFF';
                  }}
                >
                  التالي
                </button>
              </div>
            </div>
          )}

        </div>

        {/* Modals & Slide-over Drawers (100% Functionality Preserved) */}
        {whatsappModalClient && (
          <WhatsAppModal
            isOpen={Boolean(whatsappModalClient)}
            onClose={() => {
              setWhatsappModalClient(null);
              setWhatsappModalTemplate(null);
              setWhatsappModalCustomText(null);
            }}
            client={whatsappModalClient}
            initialTemplate={whatsappModalTemplate}
            initialCustomText={whatsappModalCustomText}
          />
        )}

        <NewClientQuickModal
          isOpen={isNewClientModalOpen}
          onClose={() => setIsNewClientModalOpen(false)}
          onClientCreated={() => fetchClients()}
        />

        <FlexibleRenewalModal
          isOpen={Boolean(renewalModalClient)}
          onClose={() => setRenewalModalClient(null)}
          client={renewalModalClient}
          onSuccess={() => {
            setRenewalModalClient(null);
            fetchClients();
          }}
        />

        <ClientSlideOverDrawer
          isOpen={Boolean(selectedDrawerClient)}
          onClose={() => setSelectedDrawerClient(null)}
          client={selectedDrawerClient}
          onToggleFreeze={handleToggleFreeze}
          freezingClientId={freezingClientId}
          onOpenWhatsApp={(client, template, customText) => {
            setWhatsappModalClient(client);
            setWhatsappModalTemplate(template || null);
            setWhatsappModalCustomText(customText || null);
          }}
          onOpenRenewal={(client) => setRenewalModalClient(client)}
        />

      </div>
    </AdminLayout>
  );
}
