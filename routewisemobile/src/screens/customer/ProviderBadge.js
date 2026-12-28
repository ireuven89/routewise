import React from 'react';
import { View, Text } from 'react-native';
import { useLanguage, useRTL } from '../../i18n/LanguageContext';
import { shared } from './styles';
import { colors } from '../../theme/colors';

const LABELS = { licensed: 'requestTracking.badgeLicensed', certified: 'requestTracking.badgeCertified' };

// Shown next to a provider whose licence or certificate RouteWise approved.
const ProviderBadge = ({ badge }) => {
  const { t } = useLanguage();
  const rtl = useRTL();
  if (!LABELS[badge]) return null;
  return (
    <View style={[shared.badge, { backgroundColor: colors.success, marginTop: 4 }, rtl.isRTL && { alignSelf: 'flex-end' }]}>
      <Text style={shared.badgeText}>✓ {t(LABELS[badge])}</Text>
    </View>
  );
};

export default ProviderBadge;
