import type { ThemeConfig } from "antd";

// Ant components and app-specific components share the same ink and paper palette.
const cinnabar = "#901729";
const ink = "#32252a";
const paper = "#faf7f2";
const porcelain = "#fffdf9";
const border = "#dfd5c9";
const selected = "#f8eaea";
const focus = "0 0 0 3px rgba(144,23,41,.13)";

export const facetTheme: ThemeConfig = {
  token: {
    colorPrimary: cinnabar,
    colorPrimaryHover: "#ae283c",
    colorPrimaryActive: "#711122",
    colorLink: cinnabar,
    colorLinkHover: "#ae283c",
    colorInfo: "#705135",
    colorSuccess: "#28604b",
    colorWarning: "#96540f",
    colorError: "#b32115",
    colorBgLayout: paper,
    colorBgContainer: "#ffffff",
    colorText: ink,
    colorTextHeading: "#411c24",
    colorTextSecondary: "#6b5d58",
    colorTextPlaceholder: "#867871",
    colorBorder: border,
    colorBorderSecondary: "#ece3d9",
    colorFillAlter: "#f7f1e9",
    borderRadius: 5,
    fontSize: 15,
    controlHeight: 42,
    fontFamily: '"Source Sans 3 Variable", "Noto Sans SC Variable", "Microsoft YaHei", sans-serif',
  },
  components: {
    Layout: { headerBg: porcelain, siderBg: porcelain, triggerBg: paper, triggerColor: cinnabar },
    Menu: {
      darkItemBg: "transparent",
      darkSubMenuItemBg: "#540c1d",
      darkItemColor: "#f7e7d6",
      darkItemHoverBg: "#812235",
      darkItemHoverColor: "#ffffff",
      darkItemSelectedBg: "#fff1d9",
      darkItemSelectedColor: "#771528",
      darkPopupBg: "#641426",
      itemSelectedBg: selected,
      itemSelectedColor: cinnabar,
      itemHoverBg: "#f7efe6",
      itemHoverColor: cinnabar,
      itemBorderRadius: 4,
      itemHeight: 45,
    },
    Button: {
      borderRadius: 5,
      borderRadiusLG: 5,
      borderRadiusSM: 4,
      primaryShadow: "none",
      defaultShadow: "none",
      fontWeight: 600,
    },
    Card: { borderRadiusLG: 8, headerFontSize: 17, paddingLG: 20 },
    Table: {
      headerBg: "#f8f2e9",
      headerColor: "#504139",
      rowHoverBg: "#fcf7f2",
      cellPaddingBlock: 13,
      cellPaddingInline: 14,
    },
    Tabs: { titleFontSize: 15 },
    Modal: { borderRadiusLG: 8 },
    Drawer: { colorBgElevated: porcelain },
    Input: { activeShadow: focus },
    Select: { optionSelectedBg: selected, activeOutlineColor: "rgba(144,23,41,.13)" },
    Collapse: { headerBg: "#faf6f0", contentBg: "#ffffff" },
  },
};
