import { useState, useEffect, useRef, useCallback, FormEvent } from 'react';
import {
  X,
  Smartphone,
  Store,
  ArrowRight,
  ArrowLeft,
  Download,
  CheckCircle2,
  Apple,
  QrCode as QrIcon,
  Check,
  AlertCircle,
  Loader2,
  Search,
  ChevronDown,
  Plus,
  Minus
} from 'lucide-react';
import QRCode from 'qrcode';
import { httpsCallable } from 'firebase/functions';
import { PageId } from '../types';
import { firebaseFunctions } from '../firebase';
import {
  CUSTOMER_APK_PATH,
  getCustomerApkUrl,
  IOS_APP_STORE_URL,
} from '../config/site';
import {
  BusinessOnboardingSubmitError,
  normalizeZambianPhoneForSubmit,
  submitBusinessOnboardingApplication,
  type BusinessOnboardingSubmitReceipt,
} from '../services/businessOnboardingSubmitService';

interface PublicOperatingCity {
  cityId: string;
  cityName: string;
  province: string;
}

interface PublicOperatingCitiesResponse {
  cities: PublicOperatingCity[];
}

interface PublicOnboardingProvider {
  providerId: string;
  label: string;
}

interface PublicOnboardingProvidersResponse {
  providers: PublicOnboardingProvider[];
}

type CatalogLoadState = 'idle' | 'loading' | 'ready' | 'empty' | 'error';
type CitiesLoadState = CatalogLoadState;
type ProvidersLoadState = CatalogLoadState;

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
}

type DeviceType = 'android' | 'ios' | 'desktop';
type ModalView = 'selection' | 'customer' | 'business';

interface FormErrors {
  fullName?: string;
  businessName?: string;
  email?: string;
  phone?: string;
  cities?: string;
  cityAddresses?: Record<string, string>;
  numberOfAgents?: string;
  providers?: string;
}

export default function GetStartedModal({ isOpen, onClose }: ModalProps) {
  const [view, setView] = useState<ModalView>('selection');
  const [detectedDevice, setDetectedDevice] = useState<DeviceType>('desktop');
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');
  const [, setDownloadStarted] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  // Business Owner Sign Up Form State
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  /** Selected operating cities keyed by cityId (UI key). */
  const [selectedCityIds, setSelectedCityIds] = useState<string[]>([]);
  /** Addresses keyed by cityId. */
  const [cityAddresses, setCityAddresses] = useState<Record<string, string>>({});
  const [numberOfAgents, setNumberOfAgents] = useState<string>('1');
  /** Selected providers keyed by providerId (UI key). */
  const [selectedProviderIds, setSelectedProviderIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');

  // Public operating cities from listPublicOperatingCities (us-central1)
  const [operatingCitiesList, setOperatingCitiesList] = useState<PublicOperatingCity[]>([]);
  const [cityNameById, setCityNameById] = useState<Record<string, string>>({});
  const [citiesLoadState, setCitiesLoadState] = useState<CitiesLoadState>('idle');
  const [citiesLoadError, setCitiesLoadError] = useState<string | null>(null);

  // Public providers from listPublicOnboardingProviders (us-central1)
  const [onboardingProvidersList, setOnboardingProvidersList] = useState<
    PublicOnboardingProvider[]
  >([]);
  const [providerLabelById, setProviderLabelById] = useState<Record<string, string>>(
    {}
  );
  const [providersLoadState, setProvidersLoadState] =
    useState<ProvidersLoadState>('idle');
  const [providersLoadError, setProvidersLoadError] = useState<string | null>(null);

  // City Search & Multi-Select Dropdown State
  const [isCityDropdownOpen, setIsCityDropdownOpen] = useState(false);
  const [citySearchQuery, setCitySearchQuery] = useState('');
  const cityDropdownRef = useRef<HTMLDivElement>(null);

  // Validation & Submission States
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [needsUncertainAck, setNeedsUncertainAck] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submissionReceipt, setSubmissionReceipt] =
    useState<BusinessOnboardingSubmitReceipt | null>(null);

  // Helper to detect device accurately
  const getDevice = (): DeviceType => {
    if (typeof window === 'undefined') return 'desktop';
    const ua = navigator.userAgent || navigator.vendor || (window as any).opera || '';

    // iOS detection (iPhone, iPad, iPod, or iPadOS with desktop Safari UA)
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIOS) return 'ios';

    // Android device detection
    const isAndroid = /Android/i.test(ua);
    if (isAndroid) return 'android';

    return 'desktop';
  };

  // Trigger file download programmatically
  const triggerApkDownload = useCallback(() => {
    if (typeof window === 'undefined') return;
    const link = document.createElement('a');
    link.href = CUSTOMER_APK_PATH;
    link.setAttribute('download', 'TellerBud-Customer.apk');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadStarted(true);
  }, []);

  // Generate QR Code from full public HTTPS URL
  useEffect(() => {
    if (!isOpen) return;

    const fullPublicApkUrl = getCustomerApkUrl();
    QRCode.toDataURL(fullPublicApkUrl, {
      width: 240,
      margin: 1,
      color: {
        dark: '#090D10',
        light: '#FFFFFF'
      },
      errorCorrectionLevel: 'M'
    })
      .then((url: string) => {
        setQrCodeDataUrl(url);
      })
      .catch((err: unknown) => {
        console.error('Failed to generate QR code:', err);
      });
  }, [isOpen]);

  // Handle modal lifecycle & body scroll lock
  useEffect(() => {
    if (isOpen) {
      setView('selection');
      setDownloadStarted(false);
      setSubmitError(null);
      setNeedsUncertainAck(false);
      setIsSubmitted(false);
      setIsSubmitting(false);
      setSubmissionReceipt(null);

      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      return () => {
        document.body.style.overflow = originalOverflow;
      };
    } else {
      // Clear form state ONLY after modal is closed
      const timer = setTimeout(() => {
        setFullName('');
        setBusinessName('');
        setEmail('');
        setPhone('');
        setSelectedCityIds([]);
        setCityAddresses({});
        setNumberOfAgents('1');
        setSelectedProviderIds([]);
        setMessage('');
        setFormErrors({});
        setSubmitError(null);
        setNeedsUncertainAck(false);
        setIsSubmitted(false);
        setIsSubmitting(false);
        setSubmissionReceipt(null);
        setIsCityDropdownOpen(false);
        setCitySearchQuery('');
        setOperatingCitiesList([]);
        setCityNameById({});
        setCitiesLoadState('idle');
        setCitiesLoadError(null);
        setOnboardingProvidersList([]);
        setProviderLabelById({});
        setProvidersLoadState('idle');
        setProvidersLoadError(null);
        setView('selection');
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const loadOperatingCities = useCallback(async () => {
    setCitiesLoadState('loading');
    setCitiesLoadError(null);
    setIsCityDropdownOpen(false);

    try {
      const listPublicOperatingCities = httpsCallable<
        undefined,
        PublicOperatingCitiesResponse
      >(firebaseFunctions, 'listPublicOperatingCities');

      const { data } = await listPublicOperatingCities();
      const cities = Array.isArray(data?.cities) ? data.cities : [];

      setOperatingCitiesList(cities);
      setCityNameById((prev) => {
        const next = { ...prev };
        for (const city of cities) {
          next[city.cityId] = city.cityName;
        }
        return next;
      });

      const activeIds = new Set(cities.map((city) => city.cityId));
      setCityAddresses((prev) => {
        const next: Record<string, string> = {};
        for (const [cityId, address] of Object.entries(prev)) {
          if (activeIds.has(cityId)) {
            next[cityId] = address;
          }
        }
        return next;
      });

      setFormErrors((prev) => {
        if (!prev.cityAddresses) return prev;
        const nextCityErrors: Record<string, string> = {};
        for (const [cityId, message] of Object.entries(prev.cityAddresses)) {
          if (activeIds.has(cityId)) {
            nextCityErrors[cityId] = message;
          }
        }
        return {
          ...prev,
          cityAddresses:
            Object.keys(nextCityErrors).length > 0 ? nextCityErrors : undefined,
        };
      });

      setCitiesLoadState(cities.length === 0 ? 'empty' : 'ready');
    } catch (err: unknown) {
      console.error('[TellerBud] Failed to load operating cities:', err);
      setOperatingCitiesList([]);
      setCitiesLoadState('error');
      setCitiesLoadError(
        'We couldn’t load operating cities. Please try again.'
      );
    }
  }, []);

  const loadOnboardingProviders = useCallback(async () => {
    setProvidersLoadState('loading');
    setProvidersLoadError(null);

    try {
      const listPublicOnboardingProviders = httpsCallable<
        undefined,
        PublicOnboardingProvidersResponse
      >(firebaseFunctions, 'listPublicOnboardingProviders');

      const { data } = await listPublicOnboardingProviders();
      const providers = Array.isArray(data?.providers) ? data.providers : [];

      setOnboardingProvidersList(providers);
      setProviderLabelById((prev) => {
        const next = { ...prev };
        for (const provider of providers) {
          next[provider.providerId] = provider.label;
        }
        return next;
      });

      // Keep still-active selections; inactive ids remain until the applicant updates them.
      setProvidersLoadState(providers.length === 0 ? 'empty' : 'ready');
    } catch (err: unknown) {
      console.error('[TellerBud] Failed to load onboarding providers:', err);
      setOnboardingProvidersList([]);
      setProvidersLoadState('error');
      setProvidersLoadError(
        'We couldn’t load mobile money providers. Please try again.'
      );
    }
  }, []);

  // Load public catalogs whenever the Get Started modal opens
  useEffect(() => {
    if (isOpen) {
      void loadOperatingCities();
      void loadOnboardingProviders();
    }
  }, [isOpen, loadOperatingCities, loadOnboardingProviders]);

  // Handle escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isCityDropdownOpen) {
          setIsCityDropdownOpen(false);
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, isCityDropdownOpen]);

  // Handle click outside city dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        cityDropdownRef.current &&
        !cityDropdownRef.current.contains(e.target as Node)
      ) {
        setIsCityDropdownOpen(false);
      }
    };

    if (isCityDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isCityDropdownOpen]);

  // Handle selecting "Customer"
  const handleSelectCustomer = () => {
    const device = getDevice();
    setDetectedDevice(device);
    setView('customer');

    if (device === 'android') {
      triggerApkDownload();
    }
  };

  // Handle selecting "Business Owner" -> Open sign-up form inside modal
  const handleSelectBusinessOwner = () => {
    setSubmitError(null);
    setFormErrors({});
    setView('business');
  };

  const activeCityIds = new Set(operatingCitiesList.map((city) => city.cityId));
  const inactiveSelectedCityIds = selectedCityIds.filter(
    (cityId) => !activeCityIds.has(cityId)
  );
  const activeSelectedCityIds = selectedCityIds.filter((cityId) =>
    activeCityIds.has(cityId)
  );
  const citiesAvailableForSelection =
    citiesLoadState === 'ready' && operatingCitiesList.length > 0;
  const canSubmitWithCities =
    citiesAvailableForSelection && inactiveSelectedCityIds.length === 0;

  const activeProviderIds = new Set(
    onboardingProvidersList.map((provider) => provider.providerId)
  );
  const inactiveSelectedProviderIds = selectedProviderIds.filter(
    (providerId) => !activeProviderIds.has(providerId)
  );
  const activeSelectedProviderIds = selectedProviderIds.filter((providerId) =>
    activeProviderIds.has(providerId)
  );
  const providersAvailableForSelection =
    providersLoadState === 'ready' && onboardingProvidersList.length > 0;
  const canSubmitWithProviders =
    providersAvailableForSelection &&
    inactiveSelectedProviderIds.length === 0 &&
    activeSelectedProviderIds.length > 0;
  const canSubmitApplication = canSubmitWithCities && canSubmitWithProviders;

  const getCityDisplayName = (cityId: string): string =>
    cityNameById[cityId] ||
    operatingCitiesList.find((city) => city.cityId === cityId)?.cityName ||
    cityId;

  const getProviderLabel = (providerId: string): string =>
    providerLabelById[providerId] ||
    onboardingProvidersList.find((provider) => provider.providerId === providerId)
      ?.label ||
    providerId;

  // Safe city removal to avoid accidental data loss
  const handleRemoveCitySafely = (cityId: string): boolean => {
    const cityLabel = getCityDisplayName(cityId);
    const currentAddress = (cityAddresses[cityId] || '').trim();
    if (currentAddress.length > 0) {
      const confirmRemove = window.confirm(
        `Remove "${cityLabel}"? The address entered for ${cityLabel} will also be removed.`
      );
      if (!confirmRemove) {
        return false;
      }
    }

    setSelectedCityIds((prev) => {
      const next = prev.filter((id) => id !== cityId);
      if (next.length === 0) {
        setFormErrors((curr) => ({
          ...curr,
          cities: 'Please select at least one operating city.',
        }));
      } else if (
        next.every((id) => activeCityIds.has(id)) &&
        formErrors.cities
      ) {
        setFormErrors((curr) => ({ ...curr, cities: undefined }));
      }
      return next;
    });

    setCityAddresses((prev) => {
      const next = { ...prev };
      delete next[cityId];
      return next;
    });

    if (formErrors.cityAddresses?.[cityId]) {
      setFormErrors((prev) => {
        const nextCityErrors = { ...prev.cityAddresses };
        delete nextCityErrors[cityId];
        return {
          ...prev,
          cityAddresses:
            Object.keys(nextCityErrors).length > 0 ? nextCityErrors : undefined,
        };
      });
    }

    return true;
  };

  const toggleCity = (cityId: string) => {
    if (!activeCityIds.has(cityId)) {
      return;
    }
    if (selectedCityIds.includes(cityId)) {
      handleRemoveCitySafely(cityId);
    } else {
      setSelectedCityIds((prev) => [...prev, cityId]);
      if (formErrors.cities) {
        setFormErrors((curr) => ({ ...curr, cities: undefined }));
      }
    }
  };

  const removeCity = (cityId: string) => {
    handleRemoveCitySafely(cityId);
  };

  const searchTerm = citySearchQuery.toLowerCase().trim();
  const filteredCities = operatingCitiesList.filter((city) => {
    if (!searchTerm) return true;
    return (
      city.cityName.toLowerCase().includes(searchTerm) ||
      city.province.toLowerCase().includes(searchTerm)
    );
  });

  // Number of Agents increment / decrement controls
  const handleDecrementAgents = () => {
    const current = parseInt(numberOfAgents, 10);
    if (!isNaN(current) && current > 1) {
      const nextVal = String(current - 1);
      setNumberOfAgents(nextVal);
      if (formErrors.numberOfAgents) {
        setFormErrors((prev) => ({ ...prev, numberOfAgents: undefined }));
      }
    }
  };

  const handleIncrementAgents = () => {
    const current = parseInt(numberOfAgents, 10);
    const nextVal = String(isNaN(current) ? 1 : current + 1);
    setNumberOfAgents(nextVal);
    if (formErrors.numberOfAgents) {
      setFormErrors((prev) => ({ ...prev, numberOfAgents: undefined }));
    }
  };

  const handleAgentsInputChange = (val: string) => {
    // Only whole positive digits
    const cleaned = val.replace(/[^0-9]/g, '');
    setNumberOfAgents(cleaned);
    if (formErrors.numberOfAgents && cleaned && parseInt(cleaned, 10) >= 1) {
      setFormErrors((prev) => ({ ...prev, numberOfAgents: undefined }));
    }
  };

  // Toggle mobile money provider multi-select (providerId UI key)
  const toggleProvider = (providerId: string) => {
    if (!activeProviderIds.has(providerId) && !selectedProviderIds.includes(providerId)) {
      return;
    }

    setSelectedProviderIds((prev) => {
      const next = prev.includes(providerId)
        ? prev.filter((id) => id !== providerId)
        : [...prev, providerId];

      const nextActiveCount = next.filter((id) => activeProviderIds.has(id)).length;
      const nextInactiveCount = next.filter((id) => !activeProviderIds.has(id)).length;

      if (nextActiveCount > 0 && nextInactiveCount === 0 && formErrors.providers) {
        setFormErrors((curr) => ({ ...curr, providers: undefined }));
      } else if (nextActiveCount === 0 && nextInactiveCount === 0) {
        setFormErrors((curr) => ({
          ...curr,
          providers: 'Please select at least one Mobile Money Provider.',
        }));
      }
      return next;
    });
  };

  const removeInactiveProvider = (providerId: string) => {
    setSelectedProviderIds((prev) => prev.filter((id) => id !== providerId));
    if (formErrors.providers) {
      setFormErrors((curr) => ({ ...curr, providers: undefined }));
    }
  };

  // Validate form fields
  const validateForm = (): boolean => {
    const errors: FormErrors = {};

    if (!fullName.trim()) {
      errors.fullName = 'Full Name is required.';
    }

    if (!businessName.trim()) {
      errors.businessName = 'Business Name is required.';
    }

    if (!email.trim()) {
      errors.email = 'Email Address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = 'Please enter a valid email address.';
    }

    if (!phone.trim()) {
      errors.phone = 'Phone Number is required.';
    } else {
      try {
        normalizeZambianPhoneForSubmit(phone);
      } catch {
        errors.phone =
          'Enter a valid Zambian phone number (e.g. +260773797544 or 0773797544).';
      }
    }

    if (!citiesAvailableForSelection) {
      errors.cities =
        citiesLoadState === 'empty'
          ? 'No operating cities are available yet. Please try again later.'
          : 'Operating cities are unavailable. Please retry loading cities before submitting.';
    } else if (inactiveSelectedCityIds.length > 0) {
      errors.cities =
        'One or more selected cities are no longer available. Please update your selection.';
    } else if (selectedCityIds.length === 0) {
      errors.cities = 'Please select at least one operating city.';
    }

    const agentsCount = parseInt(numberOfAgents, 10);
    if (!numberOfAgents.trim() || isNaN(agentsCount) || agentsCount < 1) {
      errors.numberOfAgents = 'Please enter a valid number of Agents (minimum 1).';
    }

    // Require one complete address for EVERY active selected city
    const cityAddressErrors: Record<string, string> = {};
    for (const cityId of selectedCityIds) {
      if (!activeCityIds.has(cityId)) continue;
      const cityLabel = getCityDisplayName(cityId);
      const addr = (cityAddresses[cityId] || '').trim();
      if (!addr) {
        cityAddressErrors[cityId] =
          `Please enter the business address for ${cityLabel}.`;
      }
    }
    if (Object.keys(cityAddressErrors).length > 0) {
      errors.cityAddresses = cityAddressErrors;
    }

    if (!providersAvailableForSelection) {
      errors.providers =
        providersLoadState === 'empty'
          ? 'No mobile money providers are available yet. Please try again later.'
          : 'Mobile money providers are unavailable. Please retry loading providers before submitting.';
    } else if (inactiveSelectedProviderIds.length > 0) {
      errors.providers =
        'One or more selected providers are no longer available. Please update your selection.';
    } else if (activeSelectedProviderIds.length === 0) {
      errors.providers = 'Please select at least one Mobile Money Provider.';
    }

    setFormErrors(errors);
    const hasTopErrors = Object.keys(errors).filter((k) => k !== 'cityAddresses').length > 0;
    const hasCityErrors = Object.keys(cityAddressErrors).length > 0;
    return !hasTopErrors && !hasCityErrors;
  };

  const submitBusinessForm = async (options?: {
    acknowledgePriorUncertain?: boolean;
  }) => {
    setSubmitError(null);

    if (isSubmitting || !canSubmitApplication) {
      return;
    }

    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);

    try {
      const cityNames = activeSelectedCityIds.map((cityId) =>
        getCityDisplayName(cityId)
      );
      const locationsPayload = activeSelectedCityIds.map((cityId) => ({
        city: getCityDisplayName(cityId),
        address: (cityAddresses[cityId] || '').trim(),
      }));
      const providerLabels = activeSelectedProviderIds.map((providerId) =>
        getProviderLabel(providerId)
      );

      const receipt = await submitBusinessOnboardingApplication(
        {
          fullName: fullName.trim(),
          businessName: businessName.trim(),
          phone: phone.trim(),
          numberOfAgents: parseInt(numberOfAgents, 10),
          operatingCities: cityNames,
          locations: locationsPayload,
          providers: providerLabels,
          email: email.trim(),
          message: message.trim() || undefined,
        },
        {},
        {
          acknowledgePriorUncertain: options?.acknowledgePriorUncertain === true,
        }
      );

      // Success only after Firebase confirms the write receipt (created true|false).
      setSubmissionReceipt(receipt);
      setIsSubmitted(true);
      setSubmitError(null);
      setNeedsUncertainAck(false);
    } catch (err: unknown) {
      console.error('[TellerBud] Business Owner submission failed:', err);
      // Keep form entries. Server idempotencyKey + local intent handle retries.
      if (err instanceof BusinessOnboardingSubmitError) {
        if (err.kind === 'details_changed_after_uncertain') {
          setNeedsUncertainAck(true);
        } else if (err.kind !== 'key_conflict') {
          setNeedsUncertainAck(false);
        }
        setSubmitError(err.message);
      } else {
        setNeedsUncertainAck(false);
        setSubmitError('We couldn’t submit your request. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitBusinessForm = async (e: FormEvent) => {
    e.preventDefault();
    await submitBusinessForm();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#090D10]/65 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tellerbud-modal-title"
    >
      <div
        ref={modalRef}
        className={`relative w-full ${
          view === 'business' ? 'max-w-2xl' : 'max-w-lg'
        } max-h-[92vh] flex flex-col bg-[#FCFCFB] text-[#182026] rounded-3xl shadow-[0_25px_60px_-15px_rgba(9,13,16,0.3)] border border-[#DDE7E7] text-left animate-in zoom-in-95 duration-200 overflow-hidden`}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 z-20 p-2.5 text-[#182026]/50 hover:text-[#090D10] rounded-full hover:bg-[#DFF4F3]/60 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="overflow-y-auto p-6 sm:p-9 flex-1">
          {/* ========================================================= */}
          {/* VIEW 1: ROLE SELECTION (CUSTOMER vs BUSINESS OWNER)       */}
          {/* ========================================================= */}
          {view === 'selection' && (
            <div>
              {/* Header */}
              <div className="mb-6 sm:mb-8 pr-8">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#DFF4F3] border border-[#008C95]/20 mb-3">
                  <span className="w-2 h-2 rounded-full bg-[#008C95]" />
                  <span className="text-[11px] font-bold tracking-wider text-[#008C95] uppercase">
                    TELLERBUD ACCESS
                  </span>
                </div>
                <h2
                  id="tellerbud-modal-title"
                  className="text-2xl sm:text-3xl font-bold text-[#090D10] tracking-tight leading-tight"
                >
                  Get TellerBud
                </h2>
                <p className="text-sm sm:text-base text-[#182026]/75 mt-1.5 font-normal leading-relaxed">
                  Choose how you would like to use TellerBud.
                </p>
              </div>

              {/* Two Large Options */}
              <div className="space-y-4">
                {/* 1. CUSTOMER OPTION */}
                <button
                  onClick={handleSelectCustomer}
                  className="w-full p-5 sm:p-6 bg-[#FFFFFF] hover:bg-[#DFF4F3]/25 border border-[#DDE7E7] hover:border-[#008C95]/60 rounded-2xl shadow-2xs hover:shadow-md transition-all text-left flex items-start gap-4 sm:gap-5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#DFF4F3] group-hover:bg-[#008C95] text-[#008C95] group-hover:text-[#FCFCFB] border border-[#008C95]/30 flex items-center justify-center shrink-0 transition-colors">
                    <Smartphone className="w-6 h-6" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[#090D10] group-hover:text-[#008C95] transition-colors">
                        Customer
                      </span>
                      <ArrowRight className="w-4 h-4 text-[#008C95] opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                    </div>
                    <p className="text-xs sm:text-sm text-[#182026]/75 mt-1 leading-relaxed font-normal">
                      Download the TellerBud Customer Mobile App to request convenient Pickup or Delivery services.
                    </p>
                  </div>
                </button>

                {/* 2. BUSINESS OWNER OPTION */}
                <button
                  onClick={handleSelectBusinessOwner}
                  className="w-full p-5 sm:p-6 bg-[#FFFFFF] hover:bg-[#DFF4F3]/25 border border-[#DDE7E7] hover:border-[#008C95]/60 rounded-2xl shadow-2xs hover:shadow-md transition-all text-left flex items-start gap-4 sm:gap-5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#DFF4F3] group-hover:bg-[#008C95] text-[#008C95] group-hover:text-[#FCFCFB] border border-[#008C95]/30 flex items-center justify-center shrink-0 transition-colors">
                    <Store className="w-6 h-6" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-lg font-bold text-[#090D10] group-hover:text-[#008C95] transition-colors">
                        Business Owner
                      </span>
                      <ArrowRight className="w-4 h-4 text-[#008C95] opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                    </div>
                    <p className="text-xs sm:text-sm text-[#182026]/75 mt-1 leading-relaxed font-normal">
                      Learn how TellerBud supports participating mobile money businesses and Agents.
                    </p>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* ========================================================= */}
          {/* VIEW 2: CUSTOMER DEVICE EXPERIENCES                       */}
          {/* ========================================================= */}
          {view === 'customer' && (
            <div>
              {/* Back Button */}
              <button
                onClick={() => setView('selection')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C95] hover:text-[#006B73] mb-5 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95] rounded-md px-1 py-0.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to options</span>
              </button>

              {/* A. ANDROID MOBILE DEVICE */}
              {detectedDevice === 'android' && (
                <div className="text-center py-4 space-y-5">
                  <div className="w-16 h-16 rounded-full bg-[#DFF4F3] text-[#008C95] border border-[#008C95]/30 flex items-center justify-center mx-auto shadow-xs">
                    <Download className="w-8 h-8 animate-bounce" />
                  </div>

                  <div>
                    <h3 className="text-xl sm:text-2xl font-bold text-[#090D10]">
                      Your TellerBud download is starting.
                    </h3>
                    <p className="text-sm text-[#182026]/80 mt-2 max-w-sm mx-auto leading-relaxed">
                      The Customer Mobile App APK is downloading to your Android device. Check your notification bar or downloads folder.
                    </p>
                  </div>

                  <div className="pt-2">
                    <button
                      onClick={triggerApkDownload}
                      className="inline-flex items-center gap-2 px-6 py-3 bg-[#008C95] hover:bg-[#006B73] text-[#FCFCFB] text-sm font-semibold rounded-full shadow-sm hover:shadow transition-all cursor-pointer"
                    >
                      <span>Download again</span>
                      <Download className="w-4 h-4" />
                    </button>
                    <p className="text-xs text-[#182026]/60 mt-2">
                      Use this fallback link in case your browser blocks automatic downloads.
                    </p>
                  </div>
                </div>
              )}

              {/* B. DESKTOP / LAPTOP DEVICE */}
              {detectedDevice === 'desktop' && (
                <div className="text-center space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-xl sm:text-2xl font-bold text-[#090D10] tracking-tight">
                      Download TellerBud on your Android phone
                    </h3>
                    <p className="text-xs sm:text-sm text-[#182026]/80 max-w-md mx-auto leading-relaxed">
                      Scan this QR Code with your phone to download the TellerBud Customer App.
                    </p>
                  </div>

                  {/* QR Code Container (sharp, high contrast, ~200-240px, centered) */}
                  <div className="flex flex-col items-center justify-center py-2">
                    <div className="p-3 bg-[#FFFFFF] rounded-2xl border border-[#DDE7E7] shadow-sm flex items-center justify-center">
                      {qrCodeDataUrl ? (
                        <img
                          src={qrCodeDataUrl}
                          alt="Scan QR code to download TellerBud Customer APK"
                          className="w-[210px] h-[210px] object-contain rounded-lg"
                        />
                      ) : (
                        <div className="w-[210px] h-[210px] flex items-center justify-center text-[#008C95] bg-[#DFF4F3]/30 rounded-lg">
                          <QrIcon className="w-12 h-12 animate-pulse" />
                        </div>
                      )}
                    </div>

                    <div className="mt-5 sm:mt-6 mb-2 text-center">
                      <a
                        href={CUSTOMER_APK_PATH}
                        download="TellerBud-Customer.apk"
                        className="group min-h-[44px] inline-flex items-center justify-center gap-2 text-[16px] sm:text-[17px] font-semibold text-[#008C95] hover:text-[#006B73] active:text-[#00484E] underline decoration-[#008C95]/50 hover:decoration-[#006B73] underline-offset-4 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95] focus-visible:ring-offset-2 rounded-lg px-3 py-2 cursor-pointer"
                      >
                        <span>Download APK directly</span>
                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {/* C. IOS / IPHONE / IPAD DEVICE */}
              {detectedDevice === 'ios' && (
                <div className="text-center py-6 space-y-5">
                  <div className="w-16 h-16 rounded-2xl bg-[#DFF4F3] text-[#008C95] border border-[#008C95]/30 flex items-center justify-center mx-auto shadow-xs">
                    <Apple className="w-8 h-8 text-[#090D10]" />
                  </div>

                  <div className="space-y-2 max-w-md mx-auto">
                    <h3 className="text-xl sm:text-2xl font-bold text-[#090D10] tracking-tight">
                      TellerBud for iOS
                    </h3>
                    <p className="text-sm text-[#182026]/80 leading-relaxed font-normal">
                      The iOS download option will be available here once the official iPhone version is published.
                    </p>
                  </div>

                  {IOS_APP_STORE_URL && (
                    <div className="pt-2">
                      <a
                        href={IOS_APP_STORE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 bg-[#090D10] hover:bg-[#182026] text-[#FCFCFB] text-sm font-semibold rounded-full shadow-sm hover:shadow transition-all cursor-pointer"
                      >
                        <span>View on App Store</span>
                        <ArrowRight className="w-4 h-4" />
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ========================================================= */}
          {/* VIEW 3: BUSINESS OWNER SIGN UP FORM & STATES              */}
          {/* ========================================================= */}
          {view === 'business' && (
            <div>
              {/* Back to Options Link */}
              {!isSubmitted && (
                <button
                  type="button"
                  onClick={() => {
                    setSubmitError(null);
                    setFormErrors({});
                    setIsCityDropdownOpen(false);
                    setView('selection');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C95] hover:text-[#006B73] mb-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95] rounded-md px-1 py-0.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to options</span>
                </button>
              )}

              {/* SUCCESS STATE */}
              {isSubmitted ? (
                <div className="text-center py-8 sm:py-12 space-y-6 animate-in fade-in zoom-in-95 duration-200">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#DFF4F3] text-[#008C95] border border-[#008C95]/30 flex items-center justify-center mx-auto shadow-xs">
                    <CheckCircle2 className="w-8 h-8 sm:w-10 sm:h-10 stroke-[2.2]" />
                  </div>

                  <div className="space-y-2 max-w-md mx-auto">
                    <h3 className="text-xl sm:text-2xl font-bold text-[#090D10] tracking-tight">
                      Request Received
                    </h3>
                    <p className="text-base sm:text-lg text-[#182026] leading-relaxed font-normal">
                      Your application has been received and is pending review. Our team
                      will contact you within 48 hours. This does not mean your business
                      has been approved.
                    </p>
                    {submissionReceipt && (
                      <div className="mt-4 p-3 rounded-xl bg-[#FCFCFB] border border-[#DDE7E7] text-left space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#182026]/60">
                          Application reference
                        </p>
                        <p className="text-sm font-semibold text-[#090D10] break-all">
                          {submissionReceipt.applicationId}
                        </p>
                        <p className="text-xs text-[#182026]/65">
                          Submitted {new Date(submissionReceipt.submittedAt).toLocaleString()} ·{' '}
                          {submissionReceipt.status}
                          {!submissionReceipt.created
                            ? ' · Existing application (retry confirmed)'
                            : ''}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[44px] px-8 py-3.5 bg-[#008C95] hover:bg-[#005F67] active:bg-[#00484E] text-[#FCFCFB] text-base font-semibold rounded-full shadow-md shadow-[#008C95]/20 hover:shadow-lg transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95] focus-visible:ring-offset-2"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ) : (
                /* BUSINESS OWNER SIGN UP FORM */
                <div>
                  {/* Form Heading & Supporting Text */}
                  <div className="mb-6 pr-6">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#DFF4F3] border border-[#008C95]/20 mb-2.5">
                      <Store className="w-3.5 h-3.5 text-[#008C95]" />
                      <span className="text-[11px] font-bold tracking-wider text-[#008C95] uppercase">
                        BUSINESS ENROLMENT
                      </span>
                    </div>
                    <h2
                      id="tellerbud-modal-title"
                      className="text-2xl sm:text-3xl font-bold text-[#090D10] tracking-tight leading-tight"
                    >
                      Business Owner Sign Up
                    </h2>
                    <p className="text-sm sm:text-base text-[#182026]/75 mt-1.5 font-normal leading-relaxed">
                      Tell us about your business and your interest in joining the TellerBud platform.
                    </p>
                  </div>

                  {/* Submission Error Banner */}
                  {submitError && (
                    <div
                      role="alert"
                      className="mb-6 p-4 rounded-2xl bg-red-50/90 border border-red-200 text-red-800 text-sm flex items-start gap-3 animate-in fade-in duration-150"
                    >
                      <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                      <div className="flex-1 font-medium space-y-2">
                        <p>{submitError}</p>
                        {needsUncertainAck && (
                          <button
                            type="button"
                            disabled={isSubmitting || !canSubmitApplication}
                            onClick={() => {
                              void submitBusinessForm({
                                acknowledgePriorUncertain: true,
                              });
                            }}
                            className="inline-flex items-center px-3 py-1.5 bg-[#008C95] hover:bg-[#005F67] disabled:opacity-60 text-[#FCFCFB] text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            I understand — submit as a new application
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={handleSubmitBusinessForm}
                    noValidate
                    className="space-y-5"
                  >
                    {/* ROW 1: Full Name & Business Name */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                      {/* Full Name */}
                      <div>
                        <label
                          htmlFor="fullName"
                          className="block text-xs font-bold text-[#090D10] uppercase tracking-wider mb-1.5"
                        >
                          Full Name <span className="text-[#008C95]">*</span>
                        </label>
                        <input
                          id="fullName"
                          type="text"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (formErrors.fullName) {
                              setFormErrors((prev) => ({ ...prev, fullName: undefined }));
                            }
                          }}
                          placeholder="e.g. Chileshe Mwape"
                          className={`w-full min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] rounded-xl border ${
                            formErrors.fullName
                              ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                              : 'border-[#DDE7E7] focus:border-[#008C95] focus:ring-[#008C95]/20'
                          } text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 transition-all`}
                        />
                        {formErrors.fullName && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.fullName}
                          </p>
                        )}
                      </div>

                      {/* Business Name */}
                      <div>
                        <label
                          htmlFor="businessName"
                          className="block text-xs font-bold text-[#090D10] uppercase tracking-wider mb-1.5"
                        >
                          Business Name <span className="text-[#008C95]">*</span>
                        </label>
                        <input
                          id="businessName"
                          type="text"
                          value={businessName}
                          onChange={(e) => {
                            setBusinessName(e.target.value);
                            if (formErrors.businessName) {
                              setFormErrors((prev) => ({ ...prev, businessName: undefined }));
                            }
                          }}
                          placeholder="e.g. Mwape Telecoms & Mobile Money"
                          className={`w-full min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] rounded-xl border ${
                            formErrors.businessName
                              ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                              : 'border-[#DDE7E7] focus:border-[#008C95] focus:ring-[#008C95]/20'
                          } text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 transition-all`}
                        />
                        {formErrors.businessName && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.businessName}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* ROW 2: Email Address & Phone Number */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                      {/* Email Address */}
                      <div>
                        <label
                          htmlFor="email"
                          className="block text-xs font-bold text-[#090D10] uppercase tracking-wider mb-1.5"
                        >
                          Email Address <span className="text-[#008C95]">*</span>
                        </label>
                        <input
                          id="email"
                          type="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (formErrors.email) {
                              setFormErrors((prev) => ({ ...prev, email: undefined }));
                            }
                          }}
                          placeholder="name@business.com"
                          className={`w-full min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] rounded-xl border ${
                            formErrors.email
                              ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                              : 'border-[#DDE7E7] focus:border-[#008C95] focus:ring-[#008C95]/20'
                          } text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 transition-all`}
                        />
                        {formErrors.email && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.email}
                          </p>
                        )}
                      </div>

                      {/* Phone Number */}
                      <div>
                        <label
                          htmlFor="phone"
                          className="block text-xs font-bold text-[#090D10] uppercase tracking-wider mb-1.5"
                        >
                          Phone Number <span className="text-[#008C95]">*</span>
                        </label>
                        <input
                          id="phone"
                          type="tel"
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value);
                            if (formErrors.phone) {
                              setFormErrors((prev) => ({ ...prev, phone: undefined }));
                            }
                          }}
                          placeholder="+260 97 123 4567"
                          className={`w-full min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] rounded-xl border ${
                            formErrors.phone
                              ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                              : 'border-[#DDE7E7] focus:border-[#008C95] focus:ring-[#008C95]/20'
                          } text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 transition-all`}
                        />
                        {formErrors.phone && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.phone}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* ROW 3: Operating City / Cities & Number of Agents */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                      {/* Operating City / Cities (Multi-select searchable dropdown with chips) */}
                      <div ref={cityDropdownRef} className="relative">
                        <div className="flex items-center justify-between mb-2">
                          <label
                            id="cities-label"
                            className="block text-xs font-bold text-[#090D10] uppercase tracking-wider"
                          >
                            Operating City / Cities <span className="text-[#008C95]">*</span>
                          </label>
                        </div>

                        {(citiesLoadState === 'loading' || citiesLoadState === 'idle') && (
                          <div
                            className="min-h-[44px] w-full px-3 py-2.5 bg-[#FFFFFF] rounded-xl border border-[#DDE7E7] flex items-center gap-2 text-sm text-[#182026]/70"
                            role="status"
                            aria-live="polite"
                          >
                            <Loader2 className="w-4 h-4 animate-spin text-[#008C95] shrink-0" />
                            <span>Loading operating cities...</span>
                          </div>
                        )}

                        {citiesLoadState === 'error' && (
                          <div
                            role="alert"
                            className="min-h-[44px] w-full px-3 py-3 bg-red-50/90 rounded-xl border border-red-200 space-y-2"
                          >
                            <p className="text-sm text-red-800 font-medium">
                              {citiesLoadError ||
                                'We couldn’t load operating cities. Please try again.'}
                            </p>
                            <button
                              type="button"
                              onClick={() => void loadOperatingCities()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#008C95] hover:bg-[#005F67] text-[#FCFCFB] text-xs font-semibold rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                            >
                              Retry
                            </button>
                          </div>
                        )}

                        {citiesLoadState === 'empty' && (
                          <div
                            role="status"
                            className="min-h-[44px] w-full px-3 py-3 bg-[#FCFCFB] rounded-xl border border-dashed border-[#DDE7E7] space-y-2"
                          >
                            <p className="text-sm text-[#182026]/75">
                              No operating cities are configured yet. Business applications
                              cannot be submitted until at least one active city is available.
                            </p>
                            <button
                              type="button"
                              onClick={() => void loadOperatingCities()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#008C95]/40 text-[#005F67] hover:bg-[#DFF4F3] text-xs font-semibold rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                            >
                              Refresh cities
                            </button>
                          </div>
                        )}

                        {citiesLoadState === 'ready' && (
                          <>
                            {inactiveSelectedCityIds.length > 0 && (
                              <div
                                role="alert"
                                className="mb-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm"
                              >
                                One or more selected cities are no longer available. Please
                                remove them from your selection to continue. The rest of your
                                form entries are unchanged.
                              </div>
                            )}

                            {/* Interactive Trigger Button */}
                            <div
                              role="combobox"
                              aria-expanded={isCityDropdownOpen}
                              aria-haspopup="listbox"
                              aria-labelledby="cities-label"
                              tabIndex={0}
                              onClick={() => setIsCityDropdownOpen((prev) => !prev)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setIsCityDropdownOpen((prev) => !prev);
                                }
                              }}
                              className={`min-h-[44px] w-full px-3 py-2 bg-[#FFFFFF] rounded-xl border cursor-pointer flex flex-wrap items-center gap-1.5 transition-all ${
                                formErrors.cities
                                  ? 'border-red-500 focus:ring-red-200'
                                  : isCityDropdownOpen
                                  ? 'border-[#008C95] ring-2 ring-[#008C95]/20'
                                  : 'border-[#DDE7E7] hover:border-[#008C95]/50'
                              } focus:outline-none focus:ring-2 focus:ring-[#008C95]/20`}
                            >
                              {selectedCityIds.length === 0 ? (
                                <span className="text-sm text-[#182026]/40 px-1 py-0.5 select-none">
                                  Select operating cities...
                                </span>
                              ) : (
                                selectedCityIds.map((cityId) => {
                                  const cityLabel = getCityDisplayName(cityId);
                                  const isInactive = !activeCityIds.has(cityId);
                                  return (
                                    <span
                                      key={cityId}
                                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium ${
                                        isInactive
                                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                                          : 'bg-[#DFF4F3] border-[#008C95]/30 text-[#005F67]'
                                      }`}
                                    >
                                      <span>
                                        {cityLabel}
                                        {isInactive ? ' (unavailable)' : ''}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          removeCity(cityId);
                                        }}
                                        className="p-0.5 hover:bg-black/10 rounded-full transition-colors cursor-pointer focus:outline-none"
                                        aria-label={`Remove ${cityLabel}`}
                                      >
                                        <X className="w-3 h-3 stroke-[2.5]" />
                                      </button>
                                    </span>
                                  );
                                })
                              )}
                              <div className="ml-auto pl-1 self-center text-[#182026]/40">
                                <ChevronDown
                                  className={`w-4 h-4 transition-transform ${
                                    isCityDropdownOpen ? 'rotate-180 text-[#008C95]' : ''
                                  }`}
                                />
                              </div>
                            </div>

                            {/* Dropdown Menu */}
                            {isCityDropdownOpen && (
                              <div className="absolute left-0 right-0 z-30 mt-1.5 bg-[#FFFFFF] border border-[#DDE7E7] rounded-2xl shadow-xl p-2.5 space-y-2 animate-in fade-in zoom-in-95 duration-150">
                                <div className="relative">
                                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#182026]/40" />
                                  <input
                                    type="text"
                                    value={citySearchQuery}
                                    onChange={(e) => setCitySearchQuery(e.target.value)}
                                    placeholder="Search operating cities..."
                                    autoFocus
                                    className="w-full pl-9 pr-3 py-2 bg-[#FCFCFB] border border-[#DDE7E7] rounded-xl text-xs sm:text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:border-[#008C95] focus:ring-1 focus:ring-[#008C95]"
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (filteredCities.length > 0) {
                                          toggleCity(filteredCities[0].cityId);
                                        }
                                      }
                                    }}
                                  />
                                </div>

                                <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                                  {filteredCities.map((city) => {
                                    const isChecked = selectedCityIds.includes(city.cityId);
                                    return (
                                      <label
                                        key={city.cityId}
                                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs sm:text-sm cursor-pointer transition-colors ${
                                          isChecked
                                            ? 'bg-[#DFF4F3]/80 text-[#005F67] font-semibold'
                                            : 'hover:bg-[#FCFCFB] text-[#182026]'
                                        }`}
                                      >
                                        <span className="flex flex-col items-start min-w-0 pr-2">
                                          <span>{city.cityName}</span>
                                          {city.province ? (
                                            <span className="text-[10px] font-normal text-[#182026]/55">
                                              {city.province}
                                            </span>
                                          ) : null}
                                        </span>
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          onChange={() => toggleCity(city.cityId)}
                                          className="w-4 h-4 rounded border-[#DDE7E7] text-[#008C95] focus:ring-[#008C95] cursor-pointer accent-[#008C95] shrink-0"
                                        />
                                      </label>
                                    );
                                  })}

                                  {filteredCities.length === 0 && (
                                    <div className="py-2 px-3 text-center">
                                      <p className="text-xs text-[#182026]/60">
                                        No operating city matches &ldquo;{citySearchQuery}
                                        &rdquo;.
                                      </p>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </>
                        )}

                        {formErrors.cities && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.cities}
                          </p>
                        )}
                      </div>

                      {/* Number of Agents (Increment/decrement numeric controls) */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <label
                            htmlFor="numberOfAgents"
                            className="block text-xs font-bold text-[#090D10] uppercase tracking-wider"
                          >
                            Number of Agents <span className="text-[#008C95]">*</span>
                          </label>
                        </div>

                        <div className="flex items-center gap-2">
                          <div
                            className={`flex items-center w-full bg-[#FFFFFF] rounded-xl border ${
                              formErrors.numberOfAgents
                                ? 'border-red-500 ring-1 ring-red-200'
                                : 'border-[#DDE7E7] focus-within:border-[#008C95] focus-within:ring-2 focus-within:ring-[#008C95]/20'
                            } overflow-hidden transition-all`}
                          >
                            {/* Decrement Button */}
                            <button
                              type="button"
                              onClick={handleDecrementAgents}
                              disabled={parseInt(numberOfAgents, 10) <= 1}
                              aria-label="Decrease number of agents"
                              className="w-11 min-h-[44px] flex items-center justify-center text-[#182026]/70 hover:text-[#008C95] hover:bg-[#DFF4F3]/50 disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer border-r border-[#DDE7E7]"
                            >
                              <Minus className="w-4 h-4" />
                            </button>

                            {/* Numeric Input */}
                            <input
                              id="numberOfAgents"
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              value={numberOfAgents}
                              onChange={(e) => handleAgentsInputChange(e.target.value)}
                              placeholder="e.g. 5"
                              className="flex-1 min-h-[44px] text-center font-semibold text-sm text-[#090D10] bg-transparent focus:outline-none px-2"
                            />

                            {/* Increment Button */}
                            <button
                              type="button"
                              onClick={handleIncrementAgents}
                              aria-label="Increase number of agents"
                              className="w-11 min-h-[44px] flex items-center justify-center text-[#182026]/70 hover:text-[#008C95] hover:bg-[#DFF4F3]/50 transition-colors cursor-pointer border-l border-[#DDE7E7]"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {formErrors.numberOfAgents && (
                          <p className="text-xs text-red-600 mt-1 font-medium">
                            {formErrors.numberOfAgents}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* NEXT SECTION: Business Locations (Dynamic City-Specific Address Fields) */}
                    <div className="pt-2">
                      <div className="mb-2.5">
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-bold text-[#090D10] uppercase tracking-wider">
                            Business Locations <span className="text-[#008C95]">*</span>
                          </label>
                          {activeSelectedCityIds.length > 0 && (
                            <span className="text-[11px] text-[#008C95] font-semibold bg-[#DFF4F3] px-2 py-0.5 rounded-full">
                              {activeSelectedCityIds.length}{' '}
                              {activeSelectedCityIds.length === 1 ? 'City' : 'Cities'} Selected
                            </span>
                          )}
                        </div>
                      </div>

                      {/* City-Specific Address Fields (active selections only) */}
                      {activeSelectedCityIds.length === 0 ? (
                        <div className="p-4 rounded-xl bg-[#FCFCFB] border border-dashed border-[#DDE7E7] text-center text-xs text-[#182026]/60">
                          Please select one or more operating cities above to provide business addresses.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {activeSelectedCityIds.map((cityId) => {
                            const cityLabel = getCityDisplayName(cityId);
                            return (
                              <div
                                key={cityId}
                                className="pt-3.5 first:pt-1 border-t first:border-t-0 border-[#DDE7E7]/80 space-y-2"
                              >
                                <div className="flex items-center justify-between">
                                  <label
                                    htmlFor={`address-${cityId}`}
                                    className="block text-xs font-bold text-[#090D10] uppercase tracking-wider"
                                  >
                                    Business Address — {cityLabel}{' '}
                                    <span className="text-[#008C95]">*</span>
                                  </label>
                                  <span className="text-[11px] font-semibold text-[#005F67] bg-[#DFF4F3] px-2 py-0.5 rounded-md">
                                    {cityLabel}
                                  </span>
                                </div>
                                <textarea
                                  id={`address-${cityId}`}
                                  rows={2}
                                  value={cityAddresses[cityId] || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setCityAddresses((prev) => ({
                                      ...prev,
                                      [cityId]: val,
                                    }));
                                    if (formErrors.cityAddresses?.[cityId]) {
                                      setFormErrors((prev) => {
                                        const nextCityErrors = {
                                          ...prev.cityAddresses,
                                        };
                                        delete nextCityErrors[cityId];
                                        return {
                                          ...prev,
                                          cityAddresses:
                                            Object.keys(nextCityErrors).length > 0
                                              ? nextCityErrors
                                              : undefined,
                                        };
                                      });
                                    }
                                  }}
                                  placeholder={`Plot / Building, Street / Road, Area, ${cityLabel}`}
                                  className={`w-full px-4 py-2.5 bg-[#FFFFFF] rounded-xl border ${
                                    formErrors.cityAddresses?.[cityId]
                                      ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                                      : 'border-[#DDE7E7] focus:border-[#008C95] focus:ring-[#008C95]/20'
                                  } text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 transition-all resize-y`}
                                />
                                {formErrors.cityAddresses?.[cityId] && (
                                  <p className="text-xs text-red-600 font-medium">
                                    {formErrors.cityAddresses[cityId]}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* NEXT: Mobile Money Provider(s) (Full Width) */}
                    <div>
                      <div className="mb-2">
                        <label className="block text-xs font-bold text-[#090D10] uppercase tracking-wider">
                          Mobile Money Provider(s) <span className="text-[#008C95]">*</span>
                        </label>
                      </div>

                      {(providersLoadState === 'loading' ||
                        providersLoadState === 'idle') && (
                        <div
                          className="min-h-[44px] w-full px-3 py-2.5 bg-[#FFFFFF] rounded-xl border border-[#DDE7E7] flex items-center gap-2 text-sm text-[#182026]/70"
                          role="status"
                          aria-live="polite"
                        >
                          <Loader2 className="w-4 h-4 animate-spin text-[#008C95] shrink-0" />
                          <span>Loading mobile money providers...</span>
                        </div>
                      )}

                      {providersLoadState === 'error' && (
                        <div
                          role="alert"
                          className="min-h-[44px] w-full px-3 py-3 bg-red-50/90 rounded-xl border border-red-200 space-y-2"
                        >
                          <p className="text-sm text-red-800 font-medium">
                            {providersLoadError ||
                              'We couldn’t load mobile money providers. Please try again.'}
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadOnboardingProviders()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#008C95] hover:bg-[#005F67] text-[#FCFCFB] text-xs font-semibold rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                          >
                            Retry
                          </button>
                        </div>
                      )}

                      {providersLoadState === 'empty' && (
                        <div
                          role="status"
                          className="min-h-[44px] w-full px-3 py-3 bg-[#FCFCFB] rounded-xl border border-dashed border-[#DDE7E7] space-y-2"
                        >
                          <p className="text-sm text-[#182026]/75">
                            No mobile money providers are configured yet. Business
                            applications cannot be submitted until at least one provider is
                            available.
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadOnboardingProviders()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#008C95]/40 text-[#005F67] hover:bg-[#DFF4F3] text-xs font-semibold rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]"
                          >
                            Refresh providers
                          </button>
                        </div>
                      )}

                      {providersLoadState === 'ready' && (
                        <>
                          {inactiveSelectedProviderIds.length > 0 && (
                            <div
                              role="alert"
                              className="mb-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm space-y-2"
                            >
                              <p>
                                One or more selected providers are no longer available.
                                Please remove them to continue. The rest of your form
                                entries are unchanged.
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {inactiveSelectedProviderIds.map((providerId) => {
                                  const label = getProviderLabel(providerId);
                                  return (
                                    <span
                                      key={providerId}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-xs font-medium"
                                    >
                                      <span>{label} (unavailable)</span>
                                      <button
                                        type="button"
                                        onClick={() => removeInactiveProvider(providerId)}
                                        className="p-0.5 hover:bg-black/10 rounded-full transition-colors cursor-pointer focus:outline-none"
                                        aria-label={`Remove ${label}`}
                                      >
                                        <X className="w-3 h-3 stroke-[2.5]" />
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                            {onboardingProvidersList.map((provider) => {
                              const isSelected = selectedProviderIds.includes(
                                provider.providerId
                              );
                              return (
                                <button
                                  key={provider.providerId}
                                  type="button"
                                  onClick={() => toggleProvider(provider.providerId)}
                                  className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-medium border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                                    isSelected
                                      ? 'bg-[#DFF4F3] border-[#008C95] text-[#005F67] font-semibold shadow-2xs'
                                      : 'bg-[#FFFFFF] border-[#DDE7E7] text-[#182026]/80 hover:border-[#008C95]/40 hover:bg-[#FCFCFB]'
                                  } focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95]`}
                                >
                                  <span>{provider.label}</span>
                                  <div
                                    className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                                      isSelected
                                        ? 'bg-[#008C95] border-[#008C95] text-white'
                                        : 'border-[#DDE7E7] bg-white'
                                    }`}
                                  >
                                    {isSelected && (
                                      <Check className="w-3 h-3 stroke-[3]" />
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </>
                      )}

                      {formErrors.providers && (
                        <p className="text-xs text-red-600 mt-1.5 font-medium">
                          {formErrors.providers}
                        </p>
                      )}
                    </div>

                    {/* NEXT: Message / Additional Information (Optional, Full Width) */}
                    <div>
                      <label
                        htmlFor="message"
                        className="block text-xs font-bold text-[#090D10] uppercase tracking-wider mb-1.5"
                      >
                        Message / Additional Information <span className="text-[11px] font-normal text-[#182026]/60 lowercase">(optional)</span>
                      </label>
                      <textarea
                        id="message"
                        rows={3}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="Provide any additional details about your store, operating hours or locations..."
                        className="w-full px-4 py-2.5 bg-[#FFFFFF] rounded-xl border border-[#DDE7E7] text-sm text-[#090D10] placeholder-[#182026]/40 focus:outline-none focus:ring-2 focus:ring-[#008C95]/20 focus:border-[#008C95] transition-all resize-y"
                      />
                    </div>

                    {/* NEXT: Submit Request Button */}
                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={isSubmitting || !canSubmitApplication}
                        className="w-full sm:w-auto min-h-[44px] px-8 py-3.5 bg-[#008C95] hover:bg-[#005F67] active:bg-[#00484E] text-[#FCFCFB] text-base font-semibold rounded-full transition-all shadow-md shadow-[#008C95]/20 hover:shadow-lg hover:shadow-[#008C95]/30 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008C95] focus-visible:ring-offset-2"
                      >
                        {isSubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Processing...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit Request</span>
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                      {!canSubmitApplication && !isSubmitting && (
                        <p className="text-xs text-[#182026]/65 mt-2">
                          {!canSubmitWithCities
                            ? citiesLoadState === 'empty'
                              ? 'Submission is disabled until operating cities are configured.'
                              : citiesLoadState === 'error' ||
                                  citiesLoadState === 'loading' ||
                                  citiesLoadState === 'idle'
                                ? 'Submission is disabled until operating cities can be loaded.'
                                : inactiveSelectedCityIds.length > 0
                                  ? 'Submission is disabled until unavailable cities are removed from your selection.'
                                  : null
                            : providersLoadState === 'empty'
                              ? 'Submission is disabled until mobile money providers are configured.'
                              : providersLoadState === 'error' ||
                                  providersLoadState === 'loading' ||
                                  providersLoadState === 'idle'
                                ? 'Submission is disabled until mobile money providers can be loaded.'
                                : inactiveSelectedProviderIds.length > 0
                                  ? 'Submission is disabled until unavailable providers are removed from your selection.'
                                  : activeSelectedProviderIds.length === 0
                                    ? 'Select at least one mobile money provider to submit.'
                                    : null}
                        </p>
                      )}
                    </div>
                  </form>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
