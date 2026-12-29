import React from "react";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { NavigatorScreenParams } from "@react-navigation/native";
import { Feather } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Platform, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import SolenceScreen from "@/screens/SolenceScreen";
import TherapyHomeScreen from "@/screens/TherapyHomeScreen";
import TherapySessionsScreen from "@/screens/TherapySessionsScreen";
import JournalScreen from "@/screens/JournalScreen";
import ProfileStackNavigator, {
  type ProfileStackParamList,
} from "@/navigation/ProfileStackNavigator";
import { useTheme } from "@/hooks/useTheme";
import { AI_CHAT_ENABLED } from "@/constants/features";

export type MainTabParamList = {
  HomeTab:
    | {
        activeConversationId?: number;
        activeConversationTitle?: string;
        breathingStarter?: string;
      }
    | undefined;
  SessionsTab: undefined;
  JournalTab: undefined;
  ProfileTab: NavigatorScreenParams<ProfileStackParamList> | undefined;
};

export type MainTabNavigatorProps = {
  authToken: string | null;
  onSignOut: () => void;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export default function MainTabNavigator({
  authToken,
  onSignOut,
}: MainTabNavigatorProps) {
  const { theme, isDark } = useTheme();
  const { t } = useTranslation();

  return (
    <Tab.Navigator
      initialRouteName="HomeTab"
      screenOptions={{
        tabBarActiveTintColor: theme.tabIconSelected,
        tabBarInactiveTintColor: theme.tabIconDefault,
        tabBarStyle: {
          position: "absolute",
          backgroundColor: Platform.select({
            ios: "transparent",
            android: theme.backgroundRoot,
          }),
          borderTopWidth: 0,
          elevation: 0,
        },
        tabBarBackground: () =>
          Platform.OS === "ios" ? (
            <BlurView
              intensity={100}
              tint={isDark ? "dark" : "light"}
              style={StyleSheet.absoluteFill}
            />
          ) : null,
        headerShown: false,
      }}
    >
      <Tab.Screen
        name="HomeTab"
        options={{
          title: AI_CHAT_ENABLED ? t("solence.header") : t("therapyHome.tab"),
          tabBarIcon: ({ color, size }) => (
            <Feather name={AI_CHAT_ENABLED ? "circle" : "home"} size={size} color={color} />
          ),
        }}
      >
        {(props) => !AI_CHAT_ENABLED ? <TherapyHomeScreen /> : (
          <SolenceScreen
            authToken={authToken}
            onSignOut={onSignOut}
            route={props.route}
            navigation={props.navigation}
          />
        )}
      </Tab.Screen>
      {!AI_CHAT_ENABLED ? <>
        <Tab.Screen
          name="SessionsTab"
          component={TherapySessionsScreen}
          options={{
            title: t("therapy.sessionsTab"),
            tabBarIcon: ({ color, size }) => <Feather name="calendar" size={size} color={color} />,
          }}
        />
        <Tab.Screen
          name="JournalTab"
          component={JournalScreen}
          options={{
            title: t("therapy.journalTab"),
            tabBarIcon: ({ color, size }) => <Feather name="book-open" size={size} color={color} />,
          }}
        />
      </> : null}
      <Tab.Screen
        name="ProfileTab"
        options={{
          title: AI_CHAT_ENABLED ? t("profile.header") : t("therapy.progressTab"),
          tabBarIcon: ({ color, size }) => (
            <Feather name={AI_CHAT_ENABLED ? "user" : "bar-chart-2"} size={size} color={color} />
          ),
        }}
      >
        {() => <ProfileStackNavigator onSignOut={onSignOut} />}
      </Tab.Screen>
    </Tab.Navigator>
  );
}
