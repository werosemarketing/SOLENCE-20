import React from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";

import ProfileScreen from "@/screens/ProfileScreen";
import { useScreenOptions } from "@/hooks/useScreenOptions";
import { AI_CHAT_ENABLED } from "@/constants/features";

export type ProfileStackParamList = {
  Profile: undefined;
};

const Stack = createNativeStackNavigator<ProfileStackParamList>();

export default function ProfileStackNavigator({
  onSignOut,
}: {
  onSignOut?: () => void;
}) {
  const screenOptions = useScreenOptions();
  const { t } = useTranslation();

  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen
        name="Profile"
        options={{
          title: AI_CHAT_ENABLED ? t("profile.header") : t("therapy.progressTab"),
        }}
      >
        {() => <ProfileScreen onSignOut={onSignOut} />}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
