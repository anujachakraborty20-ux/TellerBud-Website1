export const CUSTOMER_APK_PATH = '/downloads/TellerBud-Customer.apk';

// Resolve the full public HTTPS download URL dynamically from current domain or custom configuration
export const getCustomerApkUrl = (): string => {
  if (typeof window !== 'undefined' && window.location) {
    const origin = window.location.origin;
    return `${origin}${CUSTOMER_APK_PATH}`;
  }
  return `https://tellerbud.com${CUSTOMER_APK_PATH}`;
};

export const CUSTOMER_APK_URL = typeof window !== 'undefined' && window.location
  ? `${window.location.origin}${CUSTOMER_APK_PATH}`
  : `https://tellerbud.com${CUSTOMER_APK_PATH}`;

// Configurable iOS App Store URL (empty until official App Store listing is published)
export const IOS_APP_STORE_URL = '';

/**
 * Public website Login entry path. Header Login buttons navigate here.
 * /login redirects to the Management App main /login when
 * VITE_MANAGEMENT_APP_URL is configured (see src/config/managementApp.ts).
 */
export const LOGIN_URL: string = '/login';

// Shared official TellerBud social media URLs
export const FACEBOOK_URL: string = 'https://www.facebook.com/people/TellerBud/61594714333267/';
export const INSTAGRAM_URL: string = 'https://www.instagram.com/tellerbud_sysadmin/';
export const TWITTER_URL: string = 'https://x.com/TellerBud_ZM';
export const X_URL: string = 'https://x.com/TellerBud_ZM';

// Shared official TellerBud logo asset path
export const TELLERBUD_LOGO_URL = '/assets/TellerBud%20App%20Logo%20-%20Mix.png';

// Maintained for backward-compatibility
export const CUSTOMER_APP_DOWNLOAD_URL = CUSTOMER_APK_PATH;

export const SITE_CONFIG = {
  name: 'TellerBud',
  tagline: '',
  customerAppDownloadUrl: CUSTOMER_APK_URL,
  customerApkPath: CUSTOMER_APK_PATH,
  iosAppStoreUrl: IOS_APP_STORE_URL,
  loginUrl: LOGIN_URL,
  description:
    'TellerBud is designed to make mobile money services more accessible and convenient through secure Pickup and Delivery support.',
  contact: {
    email: 'info@tellerbud.com',
    location: 'Lusaka, Zambia',
    phone: '+260 773797544',
    phoneRaw: '+260773797544',
    whatsappUrl: 'https://wa.me/260773797544',
  },
  social: {
    facebook: FACEBOOK_URL,
    instagram: INSTAGRAM_URL,
    twitter: TWITTER_URL,
  },
};
