const browserName = (userAgent: string): string => {
  if (/Edg\//i.test(userAgent)) return 'Microsoft Edge';
  if (/OPR\//i.test(userAgent)) return 'Opera';
  if (/Firefox\//i.test(userAgent)) return 'Firefox';
  if (/CriOS\//i.test(userAgent)) return 'Chrome';
  if (/FxiOS\//i.test(userAgent)) return 'Firefox';
  if (/Chrome\//i.test(userAgent)) return 'Chrome';
  if (/Safari\//i.test(userAgent)) return 'Safari';
  return 'Browser';
};

const platformName = (userAgent: string): string => {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iOS';
  if (/Android/i.test(userAgent)) {
    const model = userAgent.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]+)?[;)]/i)?.[1]?.trim();
    return model && !/^(?:wv|linux|arm|x86)/i.test(model) ? model : 'Android';
  }
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macOS';
  if (/Linux/i.test(userAgent)) return 'Linux';
  return 'Unknown device';
};

export function deviceLabel(userAgent?: string): string {
  if (!userAgent) return 'Unknown device';
  const platform = platformName(userAgent);
  if (platform === 'Unknown device') return platform;
  return `${browserName(userAgent)} on ${platform}`.slice(0, 100);
}
