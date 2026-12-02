import { Component, OnInit, OnDestroy, ChangeDetectorRef, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { activatePageLoad } from '../../utils/route-activation';
import { SettingsService } from '../../services/settings.service';
import { AuthService } from '../../services/auth.service';
import { PromotionRuleService } from '../../services/promotion-rule.service';
import { ClassService } from '../../services/class.service';
import { validatePhoneNumber } from '../../utils/phone-validator';
import { RbacManagementComponent } from './rbac-management/rbac-management.component';

type SystemSettingsTabId =
  | 'school-information'
  | 'general'
  | 'school-settings'
  | 'student-id-prefix'
  | 'email-settings'
  | 'notifications'
  | 'module-access'
  | 'security';

type SettingsTabStat = { label: string; value: string | number };
type SettingsTabLink = { label: string; route: string };
type SettingsTabStep = { num: number; label: string; active: boolean };

@Component({
  standalone: false,  selector: 'app-settings',
templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.css']
})
export class SettingsComponent implements OnInit, OnDestroy {
  private readonly destroy$ = new Subject<void>();
  @ViewChild(RbacManagementComponent) rbacManagement?: RbacManagementComponent;
  settingsView: 'school' | 'academic' = 'school';
  activeTab: SystemSettingsTabId = 'school-information';

  readonly systemSettingsTabs: {
    id: SystemSettingsTabId;
    label: string;
    icon: string;
    description: string;
    dedicatedSave?: boolean;
  }[] = [
    {
      id: 'school-information',
      label: 'School Information',
      icon: '🏫',
      description: 'School name, contact details, logos, and public profile.'
    },
    {
      id: 'general',
      label: 'General',
      icon: '⚙️',
      description: 'Currency, leadership, and school identity defaults.'
    },
    {
      id: 'school-settings',
      label: 'Fees Settings',
      icon: '💳',
      description: 'Tuition, fees, uniforms, payroll rates, and bank payment details.'
    },
    {
      id: 'student-id-prefix',
      label: 'Student ID Prefix',
      icon: '🪪',
      description: 'Prefix used when auto-generating student identification numbers.'
    },
    {
      id: 'email-settings',
      label: 'Email Settings',
      icon: '✉️',
      description: 'SMTP configuration for outgoing system emails.'
    },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: '🔔',
      description: 'SMS and push notification toggles for key school events.',
      dedicatedSave: true
    },
    {
      id: 'module-access',
      label: 'Permissions & Roles',
      icon: '◈',
      description: 'Control which modules each role can view and use.'
    },
    {
      id: 'security',
      label: 'Security',
      icon: '🔒',
      description: 'Password policy, session timeout, and two-factor authentication.',
      dedicatedSave: true
    }
  ];
  settings: any = {
    studentIdPrefix: 'JPS',
    classLevels: [],
    feesSettings: {
      dayScholarTuitionFee: 0,
      boarderTuitionFee: 0,
      registrationFee: 0,
      deskFee: 0,
      transportCost: 0,
      diningHallCost: 0,
      otherFees: [],
      paymentBanking: {
        accountName: '',
        bankName: '',
        branch: '',
        accountNumber: '',
        paymentReferenceHint: 'Please use the account number as your payment reference.'
      }
    },
    payrollSettings: {
      loanInterestRate1Month: 0,
      loanInterestRate2Months: 0,
      loanInterestRate3Months: 0,
      banks: [] as Array<{ id: string; name: string }>
    },
    gradeThresholds: {
      excellent: 90,
      veryGood: 80,
      good: 60,
      satisfactory: 40,
      needsImprovement: 20,
      basic: 1
    },
    gradeLabels: {
      excellent: 'OUTSTANDING',
      veryGood: 'VERY HIGH',
      good: 'HIGH',
      satisfactory: 'GOOD',
      needsImprovement: 'ASPIRING',
      basic: 'BASIC',
      fail: 'UNCLASSIFIED'
    },
    schoolName: '',
    schoolAddress: '',
    schoolPhone: '',
    schoolEmail: '',
    emailSettings: {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpUsername: '',
      smtpPassword: '',
      fromName: 'School Name',
      fromAddress: 'noreply@school.com'
    },
    notificationSettings: {
      sms: {
        feePaymentReceived: false,
        studentAbsence: false,
        reportCardReady: false
      },
      whatsapp: {
        adminPhones: [] as string[]
      },
      push: {
        enabled: false
      }
    },
    securitySettings: {
      minPasswordLength: 8,
      maxLoginAttempts: 5,
      requireUppercase: true,
      requireNumber: true,
      requireSpecialChar: true,
      sessionTimeoutMinutes: 60,
      enableTwoFactorAuth: false
    },
    headmasterName: '',
    schoolMotto: '',
    schoolWebsite: '',
    schoolFacebookUrl: '',
    academicYear: new Date().getFullYear().toString(),
    currentTerm: `Term 1 ${new Date().getFullYear()}`,
    schoolLogo: null,
    schoolLogo2: null,
    currencySymbol: '$',
    universalTeacherEnabled: false,
    moduleAccess: {
      universalTeacher: {
        students: true,
        classes: true,
        subjects: true,
        exams: true,
        reportCards: true,
        rankings: true,
        finance: false,
        settings: false
      },
      teachers: {
        students: true,
        classes: true,
        subjects: true,
        exams: true,
        reportCards: true,
        rankings: true,
        finance: false,
        settings: false
      },
      parents: {
        reportCards: true,
        invoices: true,
        dashboard: true
      },
      accountant: {
        students: true,
        invoices: true,
        finance: true,
        dashboard: true,
        settings: false,
        logistics: true
      },
      admin: {
        students: true,
        teachers: true,
        classes: true,
        subjects: true,
        exams: true,
        reportCards: true,
        rankings: true,
        finance: true,
        attendance: true,
        settings: true,
        dashboard: true
      },
      students: {
        dashboard: true,
        subjects: true,
        assignments: true,
        reportCards: true,
        finance: false
      },
      demoAccount: {
        dashboard: true,
        students: true,
        teachers: true,
        classes: true,
        subjects: true,
        exams: true,
        reportCards: true,
        rankings: true,
        finance: true,
        attendance: true,
        assignments: true,
        messages: true,
        accounts: true,
        settings: false
      }
    },
    promotionRules: {
      'ECD A': 'ECD B',
      'ECD B': 'Grade 1',
      'Grade 1': 'Grade 2',
      'Grade 2': 'Grade 3',
      'Grade 3': 'Grade 4',
      'Grade 4': 'Grade 5',
      'Grade 5': 'Grade 6',
      'Grade 6': 'Grade 7',
      'Grade 7': 'Completed'
    }
  };

  loading = false;
  emailTestTo = '';
  emailTesting = false;
  emailTestResult: { ok: boolean; message: string } | null = null;
  savingNotifications = false;
  savingSecurity = false;
  /** Comma-separated admin WhatsApp numbers (UI binding for notificationSettings.whatsapp.adminPhones) */
  adminWhatsAppPhonesText = '';
  settingsLastSaved: Date | null = null;
  error = '';
  success = '';
  notificationSaveSuccess = '';
  notificationSaveError = '';
  newFeeName = '';
  newFeeAmount = 0;
  // Promotion Rules (database-backed)
  promotionRules: any[] = [];
  classes: any[] = [];
  editingPromotionRule: any | null = null;
  promotionRuleForm: {
    fromClassId: string;
    toClassId: string | null;
    isFinalClass: boolean;
    isActive: boolean;
  } = {
    fromClassId: '',
    toClassId: null,
    isFinalClass: false,
    isActive: true
  };
  loadingPromotionRules = false;
  termStartDateInput: string = '';
  termEndDateInput: string = '';
  reminders: string[] = [];
  needsPromotion: boolean = false;
  needsFeeCalculation: boolean = false;
  processingOpeningDay: boolean = false;
  processingClosingDay: boolean = false;
  loadingReminders: boolean = false;
  resettingSystem: boolean = false;
  resetConfirmText: string = '';
  uniformItems: any[] = [];
  uniformItemForm: {
    id?: string;
    name: string;
    description: string;
    unitPrice: number;
    isActive: boolean;
  } = {
    id: undefined,
    name: '',
    description: '',
    unitPrice: 0,
    isActive: true
  };
  uniformItemModalOpen = false;
  uniformItemSubmitting = false;
  uniformItemError = '';
  newBankName = '';

  constructor(
    private settingsService: SettingsService,
    private router: Router,
    private route: ActivatedRoute,
    public authService: AuthService,
    private cdr: ChangeDetectorRef,
    private promotionRuleService: PromotionRuleService,
    private classService: ClassService
  ) { }

  isDemoUser(): boolean {
    const user = this.authService.getCurrentUser();
    return user?.isDemo === true;
  }

  ngOnInit() {
    this.syncSettingsView();
    this.route.data.pipe(takeUntil(this.destroy$)).subscribe(() => this.syncSettingsView());
    this.route.queryParams.pipe(takeUntil(this.destroy$)).subscribe(params => {
      const tab = params['tab'] as SystemSettingsTabId;
      if (tab && this.systemSettingsTabs.some(t => t.id === tab)) {
        this.activeTab = tab;
        this.cdr.markForCheck();
      }
    });
    activatePageLoad(this.router, this.destroy$, '/system-settings', () => this.bootstrapPage(), { exact: false });
  }

  isTab(tab: SystemSettingsTabId): boolean {
    return this.activeTab === tab;
  }

  /** Tabs that use their own save button instead of the form footer. */
  usesDedicatedSaveButton(): boolean {
    const tab = this.systemSettingsTabs.find(t => t.id === this.activeTab);
    return !!tab?.dedicatedSave;
  }

  getActiveTabConfig() {
    return this.systemSettingsTabs.find(t => t.id === this.activeTab) ?? this.systemSettingsTabs[0];
  }

  formatSettingsSavedAt(): string {
    if (!this.settingsLastSaved) {
      return '';
    }
    return this.settingsLastSaved.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  }

  clearAlert(type: 'success' | 'error'): void {
    if (type === 'success') {
      this.success = '';
      this.notificationSaveSuccess = '';
    } else {
      this.error = '';
      this.notificationSaveError = '';
    }
    this.cdr.markForCheck();
  }

  clearNotificationSaveAlert(): void {
    this.notificationSaveSuccess = '';
    this.notificationSaveError = '';
    this.cdr.markForCheck();
  }

  get moduleAccessStats(): {
    headTeacherEnabled: boolean;
    headTeacherModules: number;
    roles: number;
    users: number;
    modules: number;
  } {
    const ut = this.settings?.moduleAccess?.universalTeacher;
    const moduleKeys = [
      'students', 'classes', 'subjects', 'exams', 'reportCards', 'finance', 'settings',
      'subjectManager', 'studentManager', 'examManager', 'logisticsManager', 'classManager', 'teacherManager',
    ] as const;
    let headTeacherModules = 0;
    if (ut) {
      for (const key of moduleKeys) {
        if (ut[key]) headTeacherModules++;
      }
    }
    return {
      headTeacherEnabled: !!this.settings?.universalTeacherEnabled,
      headTeacherModules,
      roles: this.rbacManagement?.roles?.length ?? 0,
      users: this.rbacManagement?.users?.length ?? 0,
      modules: this.rbacManagement?.modules?.length ?? 0,
    };
  }

  get activeTabStats(): SettingsTabStat[] {
    const sym = this.settings?.currencySymbol || '';
    const ns = this.settings?.notificationSettings;
    const smsOn = [
      ns?.sms?.reportCardReady,
      ns?.sms?.feePaymentReceived,
      ns?.sms?.studentAbsence,
    ].filter(Boolean).length;

    switch (this.activeTab) {
      case 'school-information':
        return [
          { label: 'School name', value: this.settings?.schoolName ? 'Set' : '—' },
          { label: 'Logo', value: this.settings?.schoolLogo ? 'Yes' : 'No' },
          { label: 'Phone', value: this.settings?.schoolPhone ? 'Set' : '—' },
          { label: 'Email', value: this.settings?.schoolEmail ? 'Set' : '—' },
          { label: 'Website', value: this.settings?.schoolWebsite ? 'Yes' : 'No' },
        ];
      case 'general':
        return [
          { label: 'Currency', value: this.settings?.currencySymbol || '—' },
          { label: 'Headmaster', value: this.settings?.headmasterName ? 'Set' : '—' },
          { label: 'Motto', value: this.settings?.schoolMotto ? 'Set' : '—' },
        ];
      case 'school-settings':
        return [
          { label: 'Day scholar', value: `${sym}${this.settings?.feesSettings?.dayScholarTuitionFee ?? 0}` },
          { label: 'Boarder', value: `${sym}${this.settings?.feesSettings?.boarderTuitionFee ?? 0}` },
          { label: 'Other fees', value: this.settings?.feesSettings?.otherFees?.length ?? 0 },
          { label: 'Uniforms', value: this.uniformItems?.length ?? 0 },
          { label: 'Banks', value: this.settings?.payrollSettings?.banks?.length ?? 0 },
        ];
      case 'student-id-prefix':
        return [
          { label: 'Prefix', value: this.settings?.studentIdPrefix || '—' },
          { label: 'Length', value: (this.settings?.studentIdPrefix || '').length },
        ];
      case 'email-settings':
        return [
          { label: 'SMTP host', value: this.settings?.emailSettings?.smtpHost ? 'Set' : '—' },
          { label: 'Port', value: this.settings?.emailSettings?.smtpPort || '—' },
          { label: 'From address', value: this.settings?.emailSettings?.fromAddress ? 'Set' : '—' },
        ];
      case 'notifications':
        return [
          { label: 'SMS toggles', value: smsOn },
          { label: 'Push', value: ns?.push?.enabled ? 'On' : 'Off' },
          { label: 'WhatsApp', value: ns?.sms?.reportCardReady ? 'On' : 'Off' },
          { label: 'Admin phones', value: (ns?.whatsapp?.adminPhones || []).length },
        ];
      case 'module-access':
        return [
          { label: 'Head teacher', value: this.moduleAccessStats.headTeacherEnabled ? 'On' : 'Off' },
          { label: 'HT modules', value: this.moduleAccessStats.headTeacherModules },
          { label: 'Roles', value: this.moduleAccessStats.roles },
          { label: 'Users', value: this.moduleAccessStats.users },
          { label: 'Modules', value: this.moduleAccessStats.modules },
        ];
      case 'security':
        return [
          { label: 'Min length', value: this.settings?.securitySettings?.minPasswordLength ?? '—' },
          { label: 'Max attempts', value: this.settings?.securitySettings?.maxLoginAttempts ?? '—' },
          { label: '2FA', value: this.settings?.securitySettings?.enableTwoFactorAuth ? 'On' : 'Off' },
          { label: 'Session (min)', value: this.settings?.securitySettings?.sessionTimeoutMinutes ?? '—' },
        ];
      default:
        return [];
    }
  }

  get activeTabCrossLinks(): SettingsTabLink[] {
    const common: SettingsTabLink[] = [
      { label: 'User management', route: '/user-management' },
      { label: 'System activity', route: '/user-log' },
    ];
    switch (this.activeTab) {
      case 'school-information':
        return [...common, { label: 'General settings', route: '/system-settings?tab=general' }];
      case 'general':
        return [...common, { label: 'School information', route: '/system-settings?tab=school-information' }];
      case 'school-settings':
        return [...common, { label: 'Finance', route: '/finance' }];
      case 'student-id-prefix':
        return [...common, { label: 'Enroll student', route: '/students/enroll_student' }];
      case 'email-settings':
        return [...common, { label: 'Notifications', route: '/system-settings?tab=notifications' }];
      case 'notifications':
        return [...common, { label: 'Email settings', route: '/system-settings?tab=email-settings' }];
      case 'module-access':
        return [
          ...common,
          { label: 'Advanced accounts', route: '/admin/manage-accounts' },
        ];
      case 'security':
        return [
          ...common,
          { label: 'Permissions & roles', route: '/system-settings?tab=module-access' },
        ];
      default:
        return common;
    }
  }

  get activeTabSteps(): SettingsTabStep[] {
    switch (this.activeTab) {
      case 'school-information':
        return [
          { num: 1, label: 'Basic details', active: true },
          { num: 2, label: 'Contact & web', active: !!(this.settings?.schoolPhone || this.settings?.schoolEmail) },
          { num: 3, label: 'Logo', active: !!this.settings?.schoolLogo },
        ];
      case 'general':
        return [
          { num: 1, label: 'Currency', active: true },
          { num: 2, label: 'Leadership', active: !!this.settings?.headmasterName },
          { num: 3, label: 'Identity', active: !!this.settings?.schoolMotto },
        ];
      case 'school-settings':
        return [
          { num: 1, label: 'Tuition & fees', active: true },
          { num: 2, label: 'Banking details', active: !!this.settings?.feesSettings?.paymentBanking?.accountNumber },
          { num: 3, label: 'Uniforms', active: (this.uniformItems?.length ?? 0) > 0 },
        ];
      case 'student-id-prefix':
        return [
          { num: 1, label: 'Set prefix', active: true },
          { num: 2, label: 'Save settings', active: !!(this.settings?.studentIdPrefix?.length) },
        ];
      case 'email-settings':
        return [
          { num: 1, label: 'SMTP server', active: true },
          { num: 2, label: 'Credentials', active: !!this.settings?.emailSettings?.smtpUsername },
          { num: 3, label: 'From address', active: !!this.settings?.emailSettings?.fromAddress },
        ];
      case 'notifications':
        return [
          { num: 1, label: 'WhatsApp', active: true },
          { num: 2, label: 'SMS', active: !!(this.settings?.notificationSettings?.sms?.feePaymentReceived || this.settings?.notificationSettings?.sms?.studentAbsence) },
          { num: 3, label: 'Save', active: false },
        ];
      case 'module-access':
        return [
          { num: 1, label: 'Permissions matrix', active: true },
          { num: 2, label: 'Head teacher', active: !!this.settings?.universalTeacherEnabled },
          ...(this.authService.isAdmin() && !this.isDemoUser()
            ? [{ num: 3, label: 'Danger zone', active: false }]
            : []),
        ];
      case 'security':
        return [
          { num: 1, label: 'Password policy', active: true },
          { num: 2, label: 'Session', active: !!this.settings?.securitySettings?.sessionTimeoutMinutes },
          { num: 3, label: 'Save', active: false },
        ];
      default:
        return [];
    }
  }

  refreshSettings(): void {
    this.loadSettings();
    if (this.activeTab === 'school-settings') {
      this.loadUniformItems();
    }
    if (this.activeTab === 'module-access') {
      this.rbacManagement?.loadAll();
    }
    this.cdr.markForCheck();
  }

  openAdvancedManagement(): void {
    this.router.navigate(['/admin/manage-accounts']);
  }

  setActiveTab(tab: SystemSettingsTabId): void {
    this.activeTab = tab;
    this.error = '';
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    this.cdr.markForCheck();
  }

  markSettingsSaved(): void {
    this.settingsLastSaved = new Date();
  }

  get logoPreviewUrl(): string | null {
    return this.settings?.schoolLogo || null;
  }

  onLogoUrlChange(value: string): void {
    const trimmed = (value || '').trim();
    if (!trimmed) {
      return;
    }
    this.settings.schoolLogo = trimmed;
  }

  private syncSettingsView(): void {
    const view = this.route.snapshot.data['settingsView'];
    this.settingsView = view === 'academic' ? 'academic' : 'school';
  }

  showSchoolSections(): boolean {
    return this.settingsView === 'school';
  }

  showAcademicSections(): boolean {
    return this.settingsView === 'academic';
  }

  get pageTitle(): string {
    return this.settingsView === 'academic' ? 'Academic Settings' : 'System Settings';
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private bootstrapPage(): void {
    this.loadSettings();
    this.loadReminders();
    this.loadUniformItems();
    this.loadClasses();
    this.loadPromotionRules();
  }

  private persistClassLevelsToLocalStorage() {
    try {
      const levels = Array.isArray(this.settings.classLevels) ? this.settings.classLevels : [];
      localStorage.setItem('settings_classLevels', JSON.stringify(levels));
    } catch (_) {}
  }

  private restoreClassLevelsFromLocalStorageIfMissing() {
    try {
      if (!Array.isArray(this.settings.classLevels) || this.settings.classLevels.length === 0) {
        const cached = localStorage.getItem('settings_classLevels');
        if (cached) {
          const arr = JSON.parse(cached);
          if (Array.isArray(arr) && arr.length > 0) {
            this.settings.classLevels = arr;
          }
        }
      } else {
        this.persistClassLevelsToLocalStorage();
      }
    } catch (_) {}
  }

  loadSettings() {
    // For demo users, always set school name to "Demo School"
    if (this.isDemoUser()) {
      this.settings.schoolName = 'Demo School';
    }
    this.loading = true;
    this.settingsService.getSettings().subscribe({
      next: (data: any) => {
        console.log('📥 Settings loaded from backend:', data);
        
        // Deep merge to ensure all saved values are restored
        // First, preserve the structure, then merge the loaded data
        if (data) {
          // Merge top-level properties
          Object.keys(data).forEach(key => {
            if (data[key] !== null && data[key] !== undefined) {
              // For nested objects, do a deep merge
              if (typeof data[key] === 'object' && !Array.isArray(data[key]) && data[key] !== null) {
                this.settings[key] = { ...this.settings[key], ...data[key] };
              } else {
                // For primitive values and arrays, replace directly
                this.settings[key] = data[key];
              }
            }
          });
        }
        
        console.log('✅ Settings after merge:', this.settings);
        
        // For demo users, always set school name to "Demo School"
        if (this.isDemoUser()) {
          this.settings.schoolName = 'Demo School';
        }
        
        // Initialize term date inputs from saved data
        if (data.termStartDate) {
          try {
            const startDate = new Date(data.termStartDate);
            if (!isNaN(startDate.getTime())) {
              this.termStartDateInput = startDate.toISOString().split('T')[0];
            }
          } catch (e) {
            console.warn('Invalid termStartDate:', data.termStartDate);
          }
        }
        if (data.termEndDate) {
          try {
            const endDate = new Date(data.termEndDate);
            if (!isNaN(endDate.getTime())) {
              this.termEndDateInput = endDate.toISOString().split('T')[0];
            }
          } catch (e) {
            console.warn('Invalid termEndDate:', data.termEndDate);
          }
        }
        
        // Initialize activeTerm if not present
        if (!this.settings.activeTerm && this.settings.currentTerm) {
          this.settings.activeTerm = this.settings.currentTerm;
        }
        
        // Ensure all saved values are properly restored
        // Restore school phone (textarea format)
        if (data.schoolPhone !== undefined) {
          this.settings.schoolPhone = data.schoolPhone;
        }
        
        // Restore school logo if present
        if (data.schoolLogo !== undefined) {
          this.settings.schoolLogo = data.schoolLogo;
        }

        // Restore school logo 2 if present
        if ((data as any).schoolLogo2 !== undefined) {
          this.settings.schoolLogo2 = (data as any).schoolLogo2;
        }
        
        // Restore school motto
        if (data.schoolMotto !== undefined) {
          this.settings.schoolMotto = data.schoolMotto;
        }
        
        // Restore all other text fields
        if (data.schoolAddress !== undefined) {
          this.settings.schoolAddress = data.schoolAddress;
        }
        if (data.schoolEmail !== undefined) {
          this.settings.schoolEmail = data.schoolEmail;
        }
        if (data.schoolWebsite !== undefined) {
          this.settings.schoolWebsite = data.schoolWebsite;
        }
        if (data.schoolFacebookUrl !== undefined) {
          this.settings.schoolFacebookUrl = data.schoolFacebookUrl;
        }
        if (data.headmasterName !== undefined) {
          this.settings.headmasterName = data.headmasterName;
        }
        if (data.schoolCode !== undefined) {
          this.settings.schoolCode = data.schoolCode;
        }
        if (data.academicYear !== undefined) {
          this.settings.academicYear = data.academicYear;
        }
        if (data.currentTerm !== undefined) {
          this.settings.currentTerm = data.currentTerm;
        }
        if (data.activeTerm !== undefined) {
          this.settings.activeTerm = data.activeTerm;
        }
        if (data.currencySymbol !== undefined) {
          this.settings.currencySymbol = data.currencySymbol;
        }
        
        console.log('✅ All settings values restored');
        
        if (!this.settings.feesSettings) {
          this.settings.feesSettings = {
            dayScholarTuitionFee: 0,
            boarderTuitionFee: 0,
            registrationFee: 0,
            deskFee: 0,
            transportCost: 0,
            diningHallCost: 0,
            otherFees: [],
            paymentBanking: {
              accountName: '',
              bankName: '',
              branch: '',
              accountNumber: '',
              paymentReferenceHint: 'Please use the account number as your payment reference.'
            }
          };
        }
        this.ensurePaymentBankingSettings();
        this.ensureEmailSettings();
        this.ensureNotificationSettings();
        this.ensureSecuritySettings();
        if (this.settings.feesSettings.registrationFee === undefined) {
          this.settings.feesSettings.registrationFee = 0;
        }
        if (this.settings.feesSettings.deskFee === undefined) {
          this.settings.feesSettings.deskFee = 0;
        }
        // Initialize transport and dining hall costs if not present
        if (this.settings.feesSettings.transportCost === undefined) {
          this.settings.feesSettings.transportCost = 0;
        }
        if (this.settings.feesSettings.diningHallCost === undefined) {
          this.settings.feesSettings.diningHallCost = 0;
        }
        // Migrate old tuitionFee to both dayScholarTuitionFee and boarderTuitionFee if needed
        if (this.settings.feesSettings.tuitionFee !== undefined && 
            this.settings.feesSettings.dayScholarTuitionFee === undefined &&
            this.settings.feesSettings.boarderTuitionFee === undefined) {
          const oldTuitionFee = this.settings.feesSettings.tuitionFee;
          this.settings.feesSettings.dayScholarTuitionFee = oldTuitionFee;
          this.settings.feesSettings.boarderTuitionFee = oldTuitionFee;
          delete this.settings.feesSettings.tuitionFee;
        }
        if (data.payrollSettings) {
          this.settings.payrollSettings = {
            loanInterestRate1Month: Number(data.payrollSettings.loanInterestRate1Month) || 0,
            loanInterestRate2Months: Number(data.payrollSettings.loanInterestRate2Months) || 0,
            loanInterestRate3Months: Number(data.payrollSettings.loanInterestRate3Months) || 0,
            banks: Array.isArray(data.payrollSettings.banks) ? data.payrollSettings.banks : []
          };
        }
        if (!this.settings.payrollSettings) {
          this.settings.payrollSettings = {
            loanInterestRate1Month: 0,
            loanInterestRate2Months: 0,
            loanInterestRate3Months: 0,
            banks: []
          };
        }
        if (!this.settings.payrollSettings.banks) {
          this.settings.payrollSettings.banks = [];
        }
        if (!this.settings.gradeThresholds) {
          this.settings.gradeThresholds = {
            excellent: 90,
            veryGood: 80,
            good: 60,
            satisfactory: 40,
            needsImprovement: 20,
            basic: 1
          };
        }
        if (!this.settings.gradeLabels) {
          this.settings.gradeLabels = {
            excellent: 'OUTSTANDING',
            veryGood: 'VERY HIGH',
            good: 'HIGH',
            satisfactory: 'GOOD',
            needsImprovement: 'ASPIRING',
            basic: 'BASIC',
            fail: 'UNCLASSIFIED'
          };
        }
        if (!Array.isArray(this.settings.classLevels)) {
          this.settings.classLevels = [];
        }
        if (!this.settings.currencySymbol) {
          this.settings.currencySymbol = '$';
        }
        if (!this.settings.currentTerm) {
          const currentYear = new Date().getFullYear();
          this.settings.currentTerm = `Term 1 ${currentYear}`;
        }
        if (!this.settings.moduleAccess) {
          this.settings.moduleAccess = {
            universalTeacher: {
              students: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: false,
              settings: false,
              subjectManager: true,
              studentManager: true,
              examManager: true,
              logisticsManager: true,
              classManager: true,
              teacherManager: true
            },
            teachers: {
              students: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: false,
              settings: false
            },
            parents: {
              reportCards: true,
              invoices: true,
              dashboard: true
            },
            accountant: {
              students: true,
              invoices: true,
              finance: true,
              dashboard: true,
              settings: false
            },
            admin: {
              students: true,
              teachers: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: true,
              attendance: true,
              settings: true,
              dashboard: true
            },
            students: {
              dashboard: true,
              subjects: true,
              assignments: true,
              reportCards: true,
              finance: false
            },
            demoAccount: {
              dashboard: true,
              students: true,
              teachers: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: true,
              attendance: true,
              settings: false
            }
          };
        } else {
          if (!this.settings.moduleAccess.universalTeacher) {
            this.settings.moduleAccess.universalTeacher = {
              students: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: false,
              settings: false,
              subjectManager: true,
              studentManager: true,
              examManager: true,
              logisticsManager: true,
              classManager: true,
              teacherManager: true
            };
          }
          // Ensure accountant and admin module access exist
          if (!this.settings.moduleAccess.accountant) {
            this.settings.moduleAccess.accountant = {
              students: true,
              invoices: true,
              finance: true,
              dashboard: true,
              settings: false,
              exams: false,
              reportCards: false,
            attendance: false,
            classes: false,
            logistics: true
            };
          } else {
            if (this.settings.moduleAccess.accountant.exams === undefined) {
              this.settings.moduleAccess.accountant.exams = false;
            }
            if (this.settings.moduleAccess.accountant.reportCards === undefined) {
              this.settings.moduleAccess.accountant.reportCards = false;
            }
            if (this.settings.moduleAccess.accountant.attendance === undefined) {
              this.settings.moduleAccess.accountant.attendance = false;
            }
          if (this.settings.moduleAccess.accountant.classes === undefined) {
            this.settings.moduleAccess.accountant.classes = false;
          }
          if (this.settings.moduleAccess.accountant.logistics === undefined) {
            this.settings.moduleAccess.accountant.logistics = true;
          }
          }
          if (!this.settings.moduleAccess.admin) {
            this.settings.moduleAccess.admin = {
              students: true,
              teachers: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: true,
              attendance: true,
              settings: true,
              dashboard: true
            };
          }
          if (!this.settings.moduleAccess.students) {
            this.settings.moduleAccess.students = {
              dashboard: true,
              subjects: true,
              assignments: true,
              reportCards: true,
              finance: false
            };
          }
          if (!this.settings.moduleAccess.demoAccount) {
            this.settings.moduleAccess.demoAccount = {
              dashboard: true,
              students: true,
              teachers: true,
              classes: true,
              subjects: true,
              exams: true,
              reportCards: true,
              rankings: true,
              finance: true,
              attendance: true,
              settings: false
            };
          }
        }
        if (!this.settings.promotionRules) {
          this.settings.promotionRules = {
            'ECD A': 'ECD B',
            'ECD B': 'Grade 1',
            'Grade 1': 'Grade 2',
            'Grade 2': 'Grade 3',
            'Grade 3': 'Grade 4',
            'Grade 4': 'Grade 5',
            'Grade 5': 'Grade 6',
            'Grade 6': 'Grade 7',
            'Grade 7': 'Completed'
          };
        }
        
        this.restoreClassLevelsFromLocalStorageIfMissing();

        if (data?.updatedAt) {
          const parsed = new Date(data.updatedAt);
          if (!isNaN(parsed.getTime())) {
            this.settingsLastSaved = parsed;
          }
        }
        
        this.loading = false;
        this.cdr.markForCheck();
        
        console.log('✅ Settings loading complete. All saved values restored.');
      },
      error: (err: any) => {
        console.error('❌ Error loading settings:', err);
        this.error = 'Failed to load settings. Please refresh the page.';
        this.loading = false;
        this.cdr.markForCheck();
      }
    });
  }

  onLogoChange(event: any, logoNumber: number = 1) {
    const file = event.target.files[0];
    if (file) {
      // Check file size (limit to 2MB)
      if (file.size > 2 * 1024 * 1024) {
        this.error = 'Image file is too large. Please use an image smaller than 2MB.';
        setTimeout(() => this.error = '', 5000);
        return;
      }

      const reader = new FileReader();
      reader.onload = (e: any) => {
        const originalDataUrl = e?.target?.result;
        if (typeof originalDataUrl === 'string' && originalDataUrl.startsWith('data:image')) {
          if (logoNumber === 2) {
            this.settings.schoolLogo2 = originalDataUrl;
          } else {
            this.settings.schoolLogo = originalDataUrl;
          }
          return;
        }
        const img = new Image();
        img.onload = () => {
          // Create canvas to resize/compress image
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 2000;
          const MAX_HEIGHT = 800;
          
          let width = img.width;
          let height = img.height;
          
          // Calculate new dimensions
          if (width > height) {
            if (width > MAX_WIDTH) {
              height = (height * MAX_WIDTH) / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width = (width * MAX_HEIGHT) / height;
              height = MAX_HEIGHT;
            }
          }
          
          canvas.width = width;
          canvas.height = height;
          
          // Draw and compress
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            // @ts-ignore
            ctx.imageSmoothingQuality = 'high';
          }
          ctx?.drawImage(img, 0, 0, width, height);
          
          const compressedDataUrl = canvas.toDataURL('image/png');

          if (logoNumber === 2) {
            this.settings.schoolLogo2 = compressedDataUrl;
          } else {
            this.settings.schoolLogo = compressedDataUrl;
          }
        };
        img.onerror = () => {
          this.error = 'Failed to load image. Please try a different image.';
          setTimeout(() => this.error = '', 5000);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    }
  }

  saveNotificationSettings(): void {
    if (this.savingNotifications) {
      return;
    }
    if (this.isDemoUser()) {
      this.error = 'Demo accounts cannot modify system settings. This is a demo environment.';
      this.notificationSaveError = this.error;
      this.notificationSaveSuccess = '';
      setTimeout(() => {
        this.error = '';
        this.notificationSaveError = '';
        this.cdr.detectChanges();
      }, 5000);
      this.scrollToNotificationSaveAlert();
      return;
    }

    this.ensureNotificationSettings();
    this.settings.notificationSettings.whatsapp.adminPhones = this.adminWhatsAppPhonesText
      .split(/[,;\n]/)
      .map((p) => p.trim())
      .filter(Boolean);
    this.savingNotifications = true;
    this.error = '';
    this.success = '';
    this.notificationSaveSuccess = '';
    this.notificationSaveError = '';

    const payload = { notificationSettings: this.settings.notificationSettings };
    this.settingsService.updateSettings(payload).subscribe({
      next: (response: any) => {
        const msg = response?.message || 'Notification settings saved successfully.';
        this.success = msg;
        this.notificationSaveSuccess = msg;
        this.notificationSaveError = '';
        this.markSettingsSaved();
        this.savingNotifications = false;
        this.cdr.detectChanges();
        this.scrollToNotificationSaveAlert();
        setTimeout(() => {
          this.success = '';
          this.notificationSaveSuccess = '';
          this.cdr.detectChanges();
        }, 6000);
      },
      error: (err: any) => {
        const msg = err?.error?.message || 'Failed to save notification settings.';
        this.error = msg;
        this.notificationSaveError = msg;
        this.notificationSaveSuccess = '';
        this.savingNotifications = false;
        this.cdr.detectChanges();
        this.scrollToNotificationSaveAlert();
        setTimeout(() => {
          this.error = '';
          this.notificationSaveError = '';
          this.cdr.detectChanges();
        }, 6000);
      }
    });
  }

  private scrollToNotificationSaveAlert(): void {
    setTimeout(() => {
      const el = document.querySelector('.notification-save-alert-wrap') as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 50);
  }

  private ensureNotificationSettings(): void {
    const defaults = {
      sms: {
        feePaymentReceived: false,
        studentAbsence: false,
        reportCardReady: false
      },
      whatsapp: {
        adminPhones: [] as string[]
      },
      push: {
        enabled: false
      }
    };
    if (!this.settings.notificationSettings || typeof this.settings.notificationSettings !== 'object') {
      this.settings.notificationSettings = JSON.parse(JSON.stringify(defaults));
      return;
    }
    if (!this.settings.notificationSettings.sms) {
      this.settings.notificationSettings.sms = { ...defaults.sms };
    } else {
      const sms = this.settings.notificationSettings.sms;
      if (sms.feePaymentReceived === undefined) sms.feePaymentReceived = false;
      if (sms.studentAbsence === undefined) sms.studentAbsence = false;
      if (sms.reportCardReady === undefined) sms.reportCardReady = false;
    }
    if (!this.settings.notificationSettings.push) {
      this.settings.notificationSettings.push = { ...defaults.push };
    } else if (this.settings.notificationSettings.push.enabled === undefined) {
      this.settings.notificationSettings.push.enabled = false;
    }
    if (!this.settings.notificationSettings.whatsapp) {
      this.settings.notificationSettings.whatsapp = { adminPhones: [] };
    } else if (!Array.isArray(this.settings.notificationSettings.whatsapp.adminPhones)) {
      this.settings.notificationSettings.whatsapp.adminPhones = [];
    }
    this.adminWhatsAppPhonesText = (this.settings.notificationSettings.whatsapp.adminPhones || []).join(', ');
  }

  saveSecuritySettings(): void {
    if (this.savingSecurity) {
      return;
    }
    if (this.isDemoUser()) {
      this.error = 'Demo accounts cannot modify system settings. This is a demo environment.';
      setTimeout(() => this.error = '', 5000);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    this.ensureSecuritySettings();
    const minLen = Number(this.settings.securitySettings.minPasswordLength);
    if (!Number.isFinite(minLen) || minLen < 4 || minLen > 128) {
      this.error = 'Minimum password length must be between 4 and 128.';
      setTimeout(() => this.error = '', 5000);
      return;
    }
    const maxAttempts = Number(this.settings.securitySettings.maxLoginAttempts);
    if (!Number.isFinite(maxAttempts) || maxAttempts < 1 || maxAttempts > 50) {
      this.error = 'Max login attempts must be between 1 and 50.';
      setTimeout(() => this.error = '', 5000);
      return;
    }
    const sessionTimeout = Number(this.settings.securitySettings.sessionTimeoutMinutes);
    if (!Number.isFinite(sessionTimeout) || sessionTimeout < 5 || sessionTimeout > 1440) {
      this.error = 'Session timeout must be between 5 and 1440 minutes.';
      setTimeout(() => this.error = '', 5000);
      return;
    }

    this.savingSecurity = true;
    this.error = '';
    this.success = '';

    const payload = { securitySettings: this.settings.securitySettings };
    this.settingsService.updateSettings(payload).subscribe({
      next: (response: any) => {
        this.success = response?.message || 'Security settings saved successfully.';
        this.markSettingsSaved();
        this.savingSecurity = false;
        this.cdr.detectChanges();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(() => {
          this.success = '';
          this.cdr.detectChanges();
        }, 5000);
      },
      error: (err: any) => {
        this.error = err?.error?.message || 'Failed to save security settings.';
        this.savingSecurity = false;
        this.cdr.detectChanges();
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  private ensureSecuritySettings(): void {
    const defaults = {
      minPasswordLength: 8,
      maxLoginAttempts: 5,
      requireUppercase: true,
      requireNumber: true,
      requireSpecialChar: true,
      sessionTimeoutMinutes: 60,
      enableTwoFactorAuth: false
    };
    if (!this.settings.securitySettings || typeof this.settings.securitySettings !== 'object') {
      this.settings.securitySettings = { ...defaults };
      return;
    }
    const s = this.settings.securitySettings;
    if (s.minPasswordLength === undefined || s.minPasswordLength === null) {
      s.minPasswordLength = defaults.minPasswordLength;
    } else {
      s.minPasswordLength = Number(s.minPasswordLength) || defaults.minPasswordLength;
    }
    if (s.maxLoginAttempts === undefined || s.maxLoginAttempts === null) {
      s.maxLoginAttempts = defaults.maxLoginAttempts;
    } else {
      s.maxLoginAttempts = Number(s.maxLoginAttempts) || defaults.maxLoginAttempts;
    }
    if (s.requireUppercase === undefined) {
      s.requireUppercase = defaults.requireUppercase;
    }
    if (s.requireNumber === undefined) {
      s.requireNumber = defaults.requireNumber;
    }
    if (s.requireSpecialChar === undefined) {
      s.requireSpecialChar = defaults.requireSpecialChar;
    }
    if (s.sessionTimeoutMinutes === undefined || s.sessionTimeoutMinutes === null) {
      s.sessionTimeoutMinutes = defaults.sessionTimeoutMinutes;
    } else {
      s.sessionTimeoutMinutes = Number(s.sessionTimeoutMinutes) || defaults.sessionTimeoutMinutes;
    }
    if (s.enableTwoFactorAuth === undefined) {
      s.enableTwoFactorAuth = defaults.enableTwoFactorAuth;
    }
  }

  /** Sends a test email with the values currently in the form (blank password = saved one). */
  sendEmailTest(): void {
    if (this.emailTesting) {
      return;
    }
    this.emailTesting = true;
    this.emailTestResult = null;
    const es = this.settings?.emailSettings || {};
    this.settingsService
      .sendTestEmail({
        to: (this.emailTestTo || '').trim() || undefined,
        emailSettings: {
          smtpHost: es.smtpHost,
          smtpPort: es.smtpPort,
          smtpUsername: es.smtpUsername,
          smtpPassword: es.smtpPassword,
          fromName: es.fromName,
          fromAddress: es.fromAddress
        }
      })
      .subscribe({
        next: (res) => {
          this.emailTesting = false;
          this.emailTestResult = { ok: true, message: res?.message || 'Test email sent.' };
          this.cdr.markForCheck();
        },
        error: (err: any) => {
          this.emailTesting = false;
          this.emailTestResult = {
            ok: false,
            message:
              err?.error?.message ||
              (err?.status === 404
                ? 'The server does not have the test-email endpoint yet. Restart or redeploy the backend.'
                : 'Could not send the test email.')
          };
          this.cdr.markForCheck();
        }
      });
  }

  private ensureEmailSettings(): void {
    const defaults = {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpUsername: '',
      smtpPassword: '',
      fromName: 'School Name',
      fromAddress: 'noreply@school.com'
    };
    if (!this.settings.emailSettings || typeof this.settings.emailSettings !== 'object') {
      this.settings.emailSettings = { ...defaults };
      return;
    }
    const es = this.settings.emailSettings;
    if (es.smtpHost === undefined || es.smtpHost === null) {
      es.smtpHost = defaults.smtpHost;
    }
    if (es.smtpPort === undefined || es.smtpPort === null) {
      es.smtpPort = defaults.smtpPort;
    }
    if (es.smtpUsername === undefined || es.smtpUsername === null) {
      es.smtpUsername = defaults.smtpUsername;
    }
    if (es.smtpPassword === undefined || es.smtpPassword === null) {
      es.smtpPassword = defaults.smtpPassword;
    }
    if (es.fromName === undefined || es.fromName === null) {
      es.fromName = defaults.fromName;
    }
    if (es.fromAddress === undefined || es.fromAddress === null) {
      es.fromAddress = defaults.fromAddress;
    }
  }

  private ensurePaymentBankingSettings(): void {
    if (!this.settings?.feesSettings) {
      return;
    }
    if (!this.settings.feesSettings.paymentBanking) {
      this.settings.feesSettings.paymentBanking = {
        accountName: '',
        bankName: '',
        branch: '',
        accountNumber: '',
        paymentReferenceHint: 'Please use the account number as your payment reference.'
      };
    }
    const pb = this.settings.feesSettings.paymentBanking;
    if (!pb.accountName?.trim()) {
      pb.accountName = this.settings.schoolName || '';
    }
    if (!pb.paymentReferenceHint?.trim()) {
      pb.paymentReferenceHint = 'Please use the account number as your payment reference.';
    }
  }

  addOtherFee() {
    if (this.newFeeName && this.newFeeAmount > 0) {
      if (!this.settings.feesSettings.otherFees) {
        this.settings.feesSettings.otherFees = [];
      }
      this.settings.feesSettings.otherFees.push({
        name: this.newFeeName,
        amount: this.newFeeAmount
      });
      this.newFeeName = '';
      this.newFeeAmount = 0;
    }
  }

  addBank(): void {
    const name = (this.newBankName || '').trim();
    if (!name) return;
    if (!this.settings.payrollSettings) {
      this.settings.payrollSettings = { loanInterestRate1Month: 0, loanInterestRate2Months: 0, loanInterestRate3Months: 0, banks: [] };
    }
    if (!this.settings.payrollSettings.banks) this.settings.payrollSettings.banks = [];
    const id = 'bank_' + Date.now();
    this.settings.payrollSettings.banks.push({ id, name });
    this.newBankName = '';
  }

  removeBank(index: number): void {
    if (!this.settings.payrollSettings?.banks) return;
    this.settings.payrollSettings.banks.splice(index, 1);
  }

  removeOtherFee(index: number) {
    this.settings.feesSettings.otherFees.splice(index, 1);
  }

  // Class Levels (Grades) management
  newClassLevel = '';
  addClassLevel() {
    const level = (this.newClassLevel || '').trim();
    if (!level) return;
    if (!Array.isArray(this.settings.classLevels)) {
      this.settings.classLevels = [];
    }
    if (!this.settings.classLevels.includes(level)) {
      this.settings.classLevels.push(level);
      this.settings.classLevels.sort((a: string, b: string) => a.localeCompare(b));
      this.persistClassLevelsToLocalStorage();
    }
    this.newClassLevel = '';
  }
  removeClassLevel(index: number) {
    if (Array.isArray(this.settings.classLevels)) {
      this.settings.classLevels.splice(index, 1);
      this.persistClassLevelsToLocalStorage();
    }
  }

  // Load classes for dropdowns
  loadClasses() {
    this.classService.getClasses().subscribe({
      next: (response: any) => {
        this.classes = Array.isArray(response) ? response : (response?.classes || []);
        // Sort by name
        this.classes.sort((a, b) => a.name.localeCompare(b.name));
      },
      error: (err: any) => {
        console.error('Error loading classes:', err);
      }
    });
  }

  // Load promotion rules from database
  loadPromotionRules() {
    this.loadingPromotionRules = true;
    this.promotionRuleService.getPromotionRules().subscribe({
      next: (rules: any) => {
        this.promotionRules = Array.isArray(rules) ? rules : [];
        this.loadingPromotionRules = false;
      },
      error: (err: any) => {
        console.error('Error loading promotion rules:', err);
        this.error = 'Failed to load promotion rules';
        this.loadingPromotionRules = false;
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  // Get active classes for dropdown (excluding the one being edited)
  getAvailableFromClasses(): any[] {
    const editingFromClassId = this.editingPromotionRule?.fromClassId;
    return this.classes.filter(c => 
      c.isActive && 
      (c.id === editingFromClassId || !this.promotionRules.find(r => r.fromClassId === c.id))
    );
  }

  // Get available to classes (all classes + "Completed" option)
  getAvailableToClasses(): any[] {
    return this.classes.filter(c => c.isActive);
  }

  // Add or update promotion rule
  savePromotionRule() {
    if (!this.promotionRuleForm.fromClassId) {
      this.error = 'Please select a From Class';
      setTimeout(() => this.error = '', 3000);
      return;
    }

    if (!this.promotionRuleForm.isFinalClass && !this.promotionRuleForm.toClassId) {
      this.error = 'Please select a To Class or mark as Final Class';
      setTimeout(() => this.error = '', 3000);
      return;
    }

    if (this.promotionRuleForm.fromClassId === this.promotionRuleForm.toClassId) {
      this.error = 'From Class and To Class cannot be the same';
      setTimeout(() => this.error = '', 3000);
      return;
    }

    // Handle "COMPLETED" option
    const toClassId = this.promotionRuleForm.toClassId === 'COMPLETED' || this.promotionRuleForm.isFinalClass 
      ? null 
      : this.promotionRuleForm.toClassId;
    const isFinalClass = this.promotionRuleForm.toClassId === 'COMPLETED' || this.promotionRuleForm.isFinalClass;

    const ruleData = {
      fromClassId: this.promotionRuleForm.fromClassId,
      toClassId: toClassId,
      isFinalClass: isFinalClass,
      isActive: this.promotionRuleForm.isActive
    };

    if (this.editingPromotionRule) {
      // Update existing rule
      this.promotionRuleService.updatePromotionRule(this.editingPromotionRule.id, ruleData).subscribe({
        next: (rule: any) => {
          this.success = 'Promotion rule updated successfully';
          this.loadPromotionRules();
          this.resetPromotionRuleForm();
          setTimeout(() => this.success = '', 5000);
        },
        error: (err: any) => {
          this.error = err.error?.message || 'Failed to update promotion rule';
          setTimeout(() => this.error = '', 5000);
        }
      });
    } else {
      // Create new rule
      this.promotionRuleService.createPromotionRule(ruleData).subscribe({
        next: (rule: any) => {
          this.success = 'Promotion rule created successfully';
          this.loadPromotionRules();
          this.resetPromotionRuleForm();
          setTimeout(() => this.success = '', 5000);
        },
        error: (err: any) => {
          this.error = err.error?.message || 'Failed to create promotion rule';
          setTimeout(() => this.error = '', 5000);
        }
      });
    }
  }

  // Edit promotion rule
  editPromotionRule(rule: any) {
    this.editingPromotionRule = rule;
    this.promotionRuleForm = {
      fromClassId: rule.fromClassId,
      toClassId: rule.isFinalClass ? 'COMPLETED' : rule.toClassId,
      isFinalClass: rule.isFinalClass,
      isActive: rule.isActive
    };
    
    // Scroll to form
    setTimeout(() => {
      const formElement = document.querySelector('.promotion-rule-form') as HTMLElement;
      if (formElement) {
        formElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  }

  // Delete promotion rule
  deletePromotionRule(rule: any) {
    if (!confirm(`Are you sure you want to delete the promotion rule from "${rule.fromClass?.name || rule.fromClass?.form}"?`)) {
      return;
    }

    this.promotionRuleService.deletePromotionRule(rule.id).subscribe({
      next: () => {
        this.success = 'Promotion rule deleted successfully';
        this.loadPromotionRules();
        setTimeout(() => this.success = '', 5000);
      },
      error: (err: any) => {
        this.error = err.error?.message || 'Failed to delete promotion rule';
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  // Cancel editing
  cancelEditPromotionRule() {
    this.resetPromotionRuleForm();
  }

  // Reset form
  resetPromotionRuleForm() {
    this.editingPromotionRule = null;
    this.promotionRuleForm = {
      fromClassId: '',
      toClassId: null,
      isFinalClass: false,
      isActive: true
    };
  }

  // Toggle rule active status
  toggleRuleStatus(rule: any) {
    this.promotionRuleService.updatePromotionRule(rule.id, {
      isActive: !rule.isActive
    }).subscribe({
      next: () => {
        this.loadPromotionRules();
      },
      error: (err: any) => {
        this.error = err.error?.message || 'Failed to update rule status';
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  // Get class display name
  getClassDisplayName(classItem: any): string {
    if (!classItem) return '';
    return classItem.name || classItem.form || 'Unknown';
  }

  // Check if class has no promotion rule (for warning)
  hasNoPromotionRule(classId: string): boolean {
    return !this.promotionRules.find(r => r.fromClassId === classId && r.isActive);
  }

  schoolPhoneError = '';

  validateSchoolPhone(): void {
    if (this.settings.schoolPhone && this.settings.schoolPhone.trim()) {
      // For textarea format, allow free-form text with phone numbers and labels
      // Allow: letters, numbers, spaces, dashes, colons, commas, plus signs, parentheses
      const allowedPattern = /^[a-zA-Z0-9\s\-:,\+()]+$/;
      
      if (!allowedPattern.test(this.settings.schoolPhone)) {
        this.schoolPhoneError = 'Phone information can only contain letters, numbers, spaces, and common punctuation (dashes, colons, commas, plus signs, parentheses)';
      } else {
        this.schoolPhoneError = '';
      }
    } else {
      this.schoolPhoneError = '';
    }
  }

  validateGradeThresholds() {
    if (!this.settings.gradeThresholds) return;
    
    const thresholds = {
      excellent: Number(this.settings.gradeThresholds.excellent) || 0,
      veryGood: Number(this.settings.gradeThresholds.veryGood) || 0,
      good: Number(this.settings.gradeThresholds.good) || 0,
      satisfactory: Number(this.settings.gradeThresholds.satisfactory) || 0,
      needsImprovement: Number(this.settings.gradeThresholds.needsImprovement) || 0,
      basic: Number(this.settings.gradeThresholds.basic || 1) || 0
    };

    // Check if thresholds are in descending order
    if (thresholds.excellent < thresholds.veryGood ||
        thresholds.veryGood < thresholds.good ||
        thresholds.good < thresholds.satisfactory ||
        thresholds.satisfactory < thresholds.needsImprovement ||
        thresholds.needsImprovement < thresholds.basic) {
      this.error = 'Grade thresholds must be in descending order (Excellent ≥ Very Good ≥ Good ≥ Satisfactory ≥ Needs Improvement ≥ Basic)';
      setTimeout(() => this.error = '', 5000);
    } else {
      // Clear error if validation passes
      if (this.error && this.error.includes('Grade thresholds')) {
        this.error = '';
      }
    }
  }

  onSubmit() {
    console.log('onSubmit() called, loading state:', this.loading);
    
    // Prevent multiple simultaneous submissions
    if (this.loading) {
      console.log('⚠️ Already saving - ignoring duplicate submission');
      return;
    }
    
    // Prevent demo users from saving settings
    if (this.isDemoUser()) {
      console.log('Demo user detected - blocking save');
      this.error = 'Demo accounts cannot modify system settings. This is a demo environment.';
      this.loading = false;
      setTimeout(() => this.error = '', 5000);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    console.log('Starting settings save...');
    this.loading = true;
    this.error = '';
    this.success = '';
    this.cdr.detectChanges(); // Ensure UI reflects loading state
    console.log('Loading state set to true');

    const normalizedSchoolName = (this.settings.schoolName || '').toString().trim();
    console.log('School name validation:', normalizedSchoolName);

    if (!normalizedSchoolName) {
      console.error('❌ Validation failed: School name is required');
      this.error = 'School name is required.';
      this.loading = false;
      this.cdr.detectChanges();
      setTimeout(() => this.error = '', 5000);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    this.settings.schoolName = normalizedSchoolName;
    console.log('✅ School name validated');

    // Convert date inputs to Date objects for backend
    if (this.termStartDateInput) {
      this.settings.termStartDate = new Date(this.termStartDateInput).toISOString();
    }
    if (this.termEndDateInput) {
      this.settings.termEndDate = new Date(this.termEndDateInput).toISOString();
    }

    // Ensure activeTerm is set (default to currentTerm if not provided)
    if (!this.settings.activeTerm && this.settings.currentTerm) {
      this.settings.activeTerm = this.settings.currentTerm;
    }

    // Ensure numeric values are numbers
    if (this.settings.feesSettings) {
      this.settings.feesSettings.dayScholarTuitionFee = Number(this.settings.feesSettings.dayScholarTuitionFee) || 0;
      this.settings.feesSettings.boarderTuitionFee = Number(this.settings.feesSettings.boarderTuitionFee) || 0;
      this.settings.feesSettings.deskFee = Number(this.settings.feesSettings.deskFee) || 0;
      this.settings.feesSettings.transportCost = Number(this.settings.feesSettings.transportCost) || 0;
      this.settings.feesSettings.diningHallCost = Number(this.settings.feesSettings.diningHallCost) || 0;
    }
    console.log('✅ Fees settings processed');

    if (this.settings.gradeThresholds) {
      console.log('Validating grade thresholds...');
      // Validate grade thresholds are in descending order
      const thresholds = {
        excellent: Number(this.settings.gradeThresholds.excellent),
        veryGood: Number(this.settings.gradeThresholds.veryGood),
        good: Number(this.settings.gradeThresholds.good),
        satisfactory: Number(this.settings.gradeThresholds.satisfactory),
        needsImprovement: Number(this.settings.gradeThresholds.needsImprovement),
        basic: Number(this.settings.gradeThresholds.basic || 1)
      };

      // Check if thresholds are in descending order
      if (thresholds.excellent < thresholds.veryGood ||
          thresholds.veryGood < thresholds.good ||
          thresholds.good < thresholds.satisfactory ||
          thresholds.satisfactory < thresholds.needsImprovement ||
          thresholds.needsImprovement < thresholds.basic) {
        console.error('❌ Validation failed: Grade thresholds not in descending order');
        this.error = 'Grade thresholds must be in descending order (Excellent ≥ Very Good ≥ Good ≥ Satisfactory ≥ Needs Improvement ≥ Basic)';
        this.loading = false;
        this.cdr.detectChanges();
        setTimeout(() => this.error = '', 5000);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Check if all values are within valid range
      if (thresholds.excellent > 100 || thresholds.excellent < 0 ||
          thresholds.veryGood > 100 || thresholds.veryGood < 0 ||
          thresholds.good > 100 || thresholds.good < 0 ||
          thresholds.satisfactory > 100 || thresholds.satisfactory < 0 ||
          thresholds.needsImprovement > 100 || thresholds.needsImprovement < 0 ||
          thresholds.basic > 100 || thresholds.basic < 0) {
        console.error('❌ Validation failed: Grade thresholds out of range');
        this.error = 'All grade thresholds must be between 0 and 100';
        this.loading = false;
        this.cdr.detectChanges();
        setTimeout(() => this.error = '', 5000);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      console.log('✅ Grade thresholds validated');

      this.settings.gradeThresholds.excellent = thresholds.excellent;
      this.settings.gradeThresholds.veryGood = thresholds.veryGood;
      this.settings.gradeThresholds.good = thresholds.good;
      this.settings.gradeThresholds.satisfactory = thresholds.satisfactory;
      this.settings.gradeThresholds.needsImprovement = thresholds.needsImprovement;
      this.settings.gradeThresholds.basic = thresholds.basic;
    }

    // Validate and trim grade labels
    if (this.settings.gradeLabels) {
      console.log('Validating grade labels...');
      if (!this.settings.gradeLabels.excellent || this.settings.gradeLabels.excellent.trim() === '') {
        console.error('❌ Validation failed: Excellent grade label required');
        this.error = 'Grade label for Excellent is required';
        this.loading = false;
        this.cdr.detectChanges();
        setTimeout(() => this.error = '', 5000);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (!this.settings.gradeLabels.veryGood || this.settings.gradeLabels.veryGood.trim() === '') {
        this.error = 'Grade label for Very Good is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }
      if (!this.settings.gradeLabels.good || this.settings.gradeLabels.good.trim() === '') {
        this.error = 'Grade label for Good is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }
      if (!this.settings.gradeLabels.satisfactory || this.settings.gradeLabels.satisfactory.trim() === '') {
        this.error = 'Grade label for Satisfactory is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }
      if (!this.settings.gradeLabels.needsImprovement || this.settings.gradeLabels.needsImprovement.trim() === '') {
        this.error = 'Grade label for Needs Improvement is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }
      if (!this.settings.gradeLabels.basic || this.settings.gradeLabels.basic.trim() === '') {
        this.error = 'Grade label for Basic is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }
      if (!this.settings.gradeLabels.fail || this.settings.gradeLabels.fail.trim() === '') {
        this.error = 'Grade label for Fail is required';
        this.loading = false;
        setTimeout(() => this.error = '', 5000);
        return;
      }

      // Trim all grade labels
      this.settings.gradeLabels.excellent = this.settings.gradeLabels.excellent.trim();
      this.settings.gradeLabels.veryGood = this.settings.gradeLabels.veryGood.trim();
      this.settings.gradeLabels.good = this.settings.gradeLabels.good.trim();
      this.settings.gradeLabels.satisfactory = this.settings.gradeLabels.satisfactory.trim();
      this.settings.gradeLabels.needsImprovement = this.settings.gradeLabels.needsImprovement.trim();
      this.settings.gradeLabels.basic = this.settings.gradeLabels.basic.trim();
      this.settings.gradeLabels.fail = this.settings.gradeLabels.fail.trim();
      console.log('✅ Grade labels validated');
    }

    // Validate school phone if provided (textarea format - allows multiple phones with labels)
    if (this.settings.schoolPhone && this.settings.schoolPhone.trim()) {
      console.log('Validating school phone (textarea format):', this.settings.schoolPhone);
      
      // For textarea format, we allow free-form text with phone numbers
      // Just check that it doesn't contain obviously invalid characters
      // Allow: letters, numbers, spaces, dashes, colons, commas, plus signs, parentheses
      const allowedPattern = /^[a-zA-Z0-9\s\-:,\+()]+$/;
      
      if (!allowedPattern.test(this.settings.schoolPhone)) {
        // Contains invalid characters
        console.error('❌ Validation failed: Phone text contains invalid characters');
        this.schoolPhoneError = 'Phone information can only contain letters, numbers, spaces, and common punctuation (dashes, colons, commas, plus signs, parentheses)';
        this.error = 'Please enter valid phone information. Only letters, numbers, and common punctuation are allowed.';
        this.loading = false;
        this.cdr.detectChanges();
        setTimeout(() => this.error = '', 5000);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      
      // Trim the phone text
      this.settings.schoolPhone = this.settings.schoolPhone.trim();
      console.log('✅ Phone text validated (free-form format allowed)');
    } else {
      console.log('✅ No phone number provided (optional field)');
    }

    // Ensure currencySymbol is set and not empty
    if (!this.settings.currencySymbol || this.settings.currencySymbol.trim() === '') {
      this.settings.currencySymbol = '$';
    }

    // Ensure payrollSettings rates are numbers
    if (this.settings.payrollSettings) {
      this.settings.payrollSettings.loanInterestRate1Month = Number(this.settings.payrollSettings.loanInterestRate1Month) || 0;
      this.settings.payrollSettings.loanInterestRate2Months = Number(this.settings.payrollSettings.loanInterestRate2Months) || 0;
      this.settings.payrollSettings.loanInterestRate3Months = Number(this.settings.payrollSettings.loanInterestRate3Months) || 0;
    }

    this.ensureEmailSettings();
    if (this.settings.emailSettings) {
      this.settings.emailSettings.smtpPort = Number(this.settings.emailSettings.smtpPort) || 587;
    }
    this.ensureNotificationSettings();
    this.ensureSecuritySettings();

    console.log('✅ All validations passed, preparing payload...');
    const payload = { ...this.settings, schoolName: normalizedSchoolName };

    console.log('Submitting settings...', payload);
    console.log('Settings service:', this.settingsService);
    
    const subscription = this.settingsService.updateSettings(payload).subscribe({
      next: (response: any) => {
        console.log('✅ Settings saved successfully! Response:', response);
        console.log('Response type:', typeof response);
        console.log('Response keys:', response ? Object.keys(response) : 'null');
        
        // Clear any previous errors first
        this.error = '';
        
        // Set success message - use backend message if available, otherwise use default
        const successMsg = response?.message || '✅ Settings saved successfully! Your changes have been applied.';
        this.success = successMsg;
        this.markSettingsSaved();
        this.loading = false;
        this.settingsService.requestBrandingRefresh();
        if (normalizedSchoolName) {
          sessionStorage.setItem('sms_schoolDisplayName', normalizedSchoolName);
        }
        this.cdr.markForCheck();
        
        // Double-check success is set
        console.log('Success message after setting:', this.success);
        console.log('Success message length:', this.success?.length);
        console.log('Component success property:', this.success);
        
        // Verify the HTML will show it
        setTimeout(() => {
          const successElement = document.querySelector('.alert-success');
          console.log('Success element in DOM:', successElement);
          console.log('Success element text:', successElement?.textContent);
        }, 200);
        
        // Scroll to top to show success message
        setTimeout(() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 100);
        
        // Reload settings to reflect changes (but don't clear success message)
        setTimeout(() => {
          this.loadSettings();
        }, 1000); // Wait 1 second before reloading to ensure success message is visible
        
        // Clear success message after 8 seconds (increased visibility time)
        setTimeout(() => {
          console.log('Clearing success message after timeout');
          this.success = '';
          this.cdr.detectChanges();
        }, 8000);
      },
      error: (err: any) => {
        console.error('❌ Error saving settings:', err);
        console.error('Error status:', err.status);
        console.error('Error message:', err.message);
        console.error('Error body:', err.error);
        console.error('Full error object:', JSON.stringify(err, null, 2));
        
        // Handle specific error cases
        let errorMessage = 'Failed to save settings. Please try again.';
        
        if (err.status === 0) {
          errorMessage = 'Cannot connect to server. Please ensure the backend server is running on port 3000.';
        } else if (err.status === 413 || err.error?.status === 413) {
          errorMessage = 'The data being saved is too large. Please reduce the size of the school logo or other large data and try again.';
        } else if (err.error?.message) {
          errorMessage = err.error.message;
        } else if (err.message) {
          errorMessage = err.message;
        }
        
        this.error = errorMessage;
        this.loading = false;
        this.success = ''; // Clear any previous success message
        
        // Force change detection
        this.cdr.detectChanges();
        
        // Scroll to top to show error message
        setTimeout(() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 100);
        
        // Clear error message after 5 seconds
        setTimeout(() => {
          this.error = '';
          this.cdr.detectChanges();
        }, 5000);
      },
      complete: () => {
        console.log('Settings update observable completed');
      }
    });
  }

  loadUniformItems() {
    this.settingsService.getUniformItems().subscribe({
      next: (items: any[]) => {
        this.uniformItems = items || [];
      },
      error: (err: any) => {
        console.error('Error loading uniform items:', err);
      }
    });
  }

  openUniformItemModal(item?: any) {
    if (item) {
      this.uniformItemForm = {
        id: item.id,
        name: item.name,
        description: item.description || '',
        unitPrice: parseFloat(String(item.unitPrice || 0)),
        isActive: item.isActive !== false
      };
    } else {
      this.uniformItemForm = {
        id: undefined,
        name: '',
        description: '',
        unitPrice: 0,
        isActive: true
      };
    }
    this.uniformItemError = '';
    this.uniformItemModalOpen = true;
  }

  closeUniformItemModal() {
    this.uniformItemModalOpen = false;
    this.uniformItemSubmitting = false;
    this.uniformItemError = '';
  }

  private setSuccess(msg: string, ms: number = 5000) {
    this.success = msg;
    setTimeout(() => {
      if (this.success === msg) {
        this.success = '';
        this.cdr.detectChanges();
      }
    }, ms);
  }

  saveUniformItem() {
    if (!this.uniformItemForm.name || this.uniformItemForm.name.trim() === '') {
      this.uniformItemError = 'Uniform item name is required';
      return;
    }

    if (this.uniformItemForm.unitPrice === null || this.uniformItemForm.unitPrice === undefined || this.uniformItemForm.unitPrice < 0) {
      this.uniformItemError = 'Please enter a valid price';
      return;
    }

    this.uniformItemSubmitting = true;
    const payload = {
      name: this.uniformItemForm.name.trim(),
      description: this.uniformItemForm.description?.trim() || '',
      unitPrice: Number(this.uniformItemForm.unitPrice),
      isActive: this.uniformItemForm.isActive
    };

    const request$ = this.uniformItemForm.id
      ? this.settingsService.updateUniformItem(this.uniformItemForm.id, payload)
      : this.settingsService.createUniformItem(payload);

    request$.subscribe({
      next: (response: any) => {
        this.uniformItemSubmitting = false;
        this.setSuccess(response?.message || 'Uniform item saved successfully!');
        this.loadUniformItems();
        this.closeUniformItemModal();
      },
      error: (err: any) => {
        this.uniformItemSubmitting = false;
        this.uniformItemError = err.error?.message || 'Failed to save uniform item';
      }
    });
  }

  deleteUniformItem(item: any) {
    if (!item?.id) {
      return;
    }

    if (!confirm(`Delete uniform item "${item.name}"? This cannot be undone.`)) {
      return;
    }

    this.settingsService.deleteUniformItem(item.id).subscribe({
      next: (response: any) => {
        this.setSuccess(response?.message || 'Uniform item deleted successfully');
        this.loadUniformItems();
      },
      error: (err: any) => {
        this.error = err.error?.message || 'Failed to delete uniform item';
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  loadReminders() {
    this.loadingReminders = true;
    this.settingsService.getYearEndReminders().subscribe({
      next: (data: any) => {
        this.reminders = data.reminders || [];
        this.needsPromotion = data.needsPromotion || false;
        this.needsFeeCalculation = data.needsFeeCalculation || false;
        this.loadingReminders = false;
      },
      error: (err: any) => {
        console.error('Error loading reminders:', err);
        this.loadingReminders = false;
      }
    });
  }

  processOpeningDay() {
    if (!confirm('Are you sure you want to process opening day? This will mark all pending invoices as due.')) {
      return;
    }

    this.processingOpeningDay = true;
    this.error = '';
    this.success = '';

    this.settingsService.processOpeningDay().subscribe({
      next: (response: any) => {
        this.setSuccess(response.message || 'Opening day processed successfully!');
        this.processingOpeningDay = false;
      },
      error: (err: any) => {
        console.error('Error processing opening day:', err);
        this.error = err.error?.message || 'Failed to process opening day. Please try again.';
        this.processingOpeningDay = false;
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  processClosingDay() {
    if (!confirm('Are you sure you want to process closing day? This will calculate closing balances for all students (current balance + fees for next term).')) {
      return;
    }

    this.processingClosingDay = true;
    this.error = '';
    this.success = '';

    this.settingsService.processClosingDay().subscribe({
      next: (response: any) => {
        this.setSuccess(response.message || 'Closing day processed successfully!');
        this.processingClosingDay = false;
        this.loadReminders(); // Refresh reminders after processing
      },
      error: (err: any) => {
        console.error('Error processing closing day:', err);
        this.error = err.error?.message || 'Failed to process closing day. Please try again.';
        this.processingClosingDay = false;
        setTimeout(() => this.error = '', 5000);
      }
    });
  }

  resetSystemData() {
    if (!(this.authService.hasRole('admin') || this.authService.hasRole('superadmin'))) {
      return;
    }

    if (this.isDemoUser()) {
      return;
    }

    if ((this.resetConfirmText || '').trim().toUpperCase() !== 'RESET') {
      alert('To confirm, please type RESET in the confirmation box before proceeding.');
      return;
    }

    const confirmed = confirm(
      'This will permanently delete all students, parents, invoices, attendance, marks, timetables, messages and other transactional data. ' +
      'Admin accounts and core settings will be kept so you can continue logging in. ' +
      'This action cannot be undone. Do you want to continue?'
    );

    if (!confirmed) {
      return;
    }

    this.resettingSystem = true;
    this.error = '';
    this.success = '';

    this.settingsService.resetSystemData({ confirm: true }).subscribe({
      next: (response: any) => {
        this.setSuccess(response?.message || 'System data reset successfully.', 7000);
        this.resettingSystem = false;
        this.resetConfirmText = '';
      },
      error: (err: any) => {
        console.error('Error resetting system data:', err);
        this.error = err.error?.message || 'Failed to reset system data. Please try again.';
        this.resettingSystem = false;
        this.resetConfirmText = '';
        setTimeout(() => this.error = '', 7000);
      }
    });
  }
}

