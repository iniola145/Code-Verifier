import { RuleMetadata, VerificationRule } from "../types/verifier";
import { ALL_RULES as IMPLEMENTED_RULES } from "./react-native-rules";

type MetadataFields = Omit<
  RuleMetadata,
  "id" | "name" | "description" | "category" | "defaultSeverity" | "cweId"
>;

const METADATA: Record<string, MetadataFields> = {
  "RN-SEC-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "RN-SEC-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "RN-SEC-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.android.com/privacy-and-security/risks/webview-unsafe-file-inclusion",
  },
  "REACT-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "REACT-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "REACT-003": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/reference/react/useEffect",
  },
  "SEC-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "AI-NULL-001": {
    confidence: "MEDIUM",
    requirements: ["AST", "CFG", "ABSTRACT_INTERPRETATION"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "AI-TAINT-001": {
    confidence: "HIGH",
    requirements: ["AST", "CFG", "ABSTRACT_INTERPRETATION"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "SEC-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SEC-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB"],
  },
  "SEC-006": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["WEB", "REACT"],
  },
  "SEC-007": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/78.html",
  },
  "SEC-008": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/89.html",
  },
  "SEC-009": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/918.html",
  },
  "SEC-010": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/22.html",
  },
  "SEC-011": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/338.html",
  },
  "SEC-012": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/1321.html",
  },
  "SEC-013": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/532.html",
  },
  "SEC-014": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl:
      "https://github.com/auth0/node-jsonwebtoken#jwtdecodetoken--options",
  },
  "SEC-015": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/915.html",
  },
  "SEC-016": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl:
      "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html",
  },
  "SEC-017": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/942.html",
  },
  "LOGIC-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map",
  },
  "LOGIC-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-004": {
    confidence: "HIGH",
    requirements: ["AST", "TYPE_INFORMATION"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-006": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-007": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-008": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-009": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-010": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "LOGIC-011": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "RACE-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "RACE-002": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RACE-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO", "WEB"],
  },
  "RACE-004": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RACE-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RACE-006": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "RACE-007": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RACE-008": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RACE-009": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "RACE-010": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "QUERY-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://tanstack.com/query/latest/docs/framework/react/guides/query-keys",
  },
  "QUERY-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "QUERY-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "QUERY-004": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "MUTATION-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "MUTATION-002": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "OFFLINE-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "STATE-001": {
    confidence: "HIGH",
    requirements: ["AST", "CFG"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "SERVICE-006": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "FORM-001": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "FORM-002": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "FORM-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "FORM-004": {
    confidence: "MEDIUM",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "FORM-005": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "STYLE-001": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "STYLE-002": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "COMP-001": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "COMP-002": {
    confidence: "MEDIUM",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "COMP-003": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "COMP-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "ASYNC-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/forEach",
  },
  "ASYNC-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "REACT-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/reference/react/useEffect",
  },
  "REACT-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/learn/rendering-lists",
  },
  "REACT-006": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/reference/react/useEffect#updating-state-based-on-previous-state-from-an-effect",
  },
  "REACT-007": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/reference/react/useRef",
  },
  "REACT-008": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
  },
  "RN-COR-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://reactnative.dev/docs/flatlist#keyextractor",
  },
  "RN-COR-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://reactnative.dev/docs/animations",
  },
  "RN-COR-003": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://reactnative.dev/docs/animations",
  },
  "RN-COR-004": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://reactnative.dev/docs/panresponder",
  },
  "REL-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "REL-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "QUAL-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map",
  },
  "TYPE-001": {
    confidence: "HIGH",
    requirements: ["AST", "TYPE_INFORMATION", "PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://typescript-eslint.io/rules/no-floating-promises/",
  },
  "TYPE-002": {
    confidence: "HIGH",
    requirements: ["AST", "TYPE_INFORMATION", "PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://typescript-eslint.io/rules/no-misused-promises/",
  },
  "MOB-001": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.android.com/privacy-and-security/risks/backup-best-practices",
  },
  "MOB-002": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowsarbitraryloads",
  },
  "MOB-003": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.android.com/privacy-and-security/risks/access-control-to-exported-components",
  },
  "MOB-004": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.android.com/privacy-and-security/risks/android-debuggable",
  },
  "MOB-005": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.apple.com/documentation/bundleresources/information-property-list/uifilesharingenabled",
  },
  "MOB-006": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.android.com/privacy-and-security/minimize-permission-requests",
  },
  "API-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/209.html",
  },
  "API-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl:
      "https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html",
  },
  "API-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
  },
  "AUTH-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "WEB"],
    documentationUrl: "https://cwe.mitre.org/data/definitions/862.html",
  },
  "SUP-001": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://docs.github.com/en/actions/security-guides/security-hardening-for-github-actions",
  },
  "SUP-002": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://docs.github.com/en/actions/security-guides/security-hardening-for-github-actions",
  },
  "SUP-003": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://docs.docker.com/reference/build-checks/secrets-used-in-arg-or-env/",
  },
  "SUP-004": {
    confidence: "MEDIUM",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://docs.docker.com/build/building/best-practices/",
  },
  "IAC-001": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://kubernetes.io/docs/concepts/security/pod-security-standards/",
  },
  "IAC-002": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://kubernetes.io/docs/concepts/security/pod-security-standards/",
  },
  "IAC-003": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://developer.hashicorp.com/terraform/language/resources/syntax",
  },
  "WEB-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["WEB", "REACT"],
  },
  "WEB-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["WEB", "REACT"],
    documentationUrl:
      "https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage",
  },
  "HYG-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "HYG-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "HYG-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "HYG-004": {
    confidence: "MEDIUM",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "NET-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "NET-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB"],
    documentationUrl: "https://nodejs.org/api/tls.html",
  },
  "NAV-001": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://docs.expo.dev/router/basics/notation/",
  },
  "NAV-002": {
    confidence: "HIGH",
    requirements: ["AST", "PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://docs.expo.dev/router/navigating-pages/",
  },
  "NAT-001": {
    confidence: "HIGH",
    requirements: ["PROJECT_CONTEXT"],
    frameworks: ["REACT_NATIVE", "EXPO"],
    documentationUrl: "https://docs.expo.dev/modules/autolinking/",
  },
  "REACT-009": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-010": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-011": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-012": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-013": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-014": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-015": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-016": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-017": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-018": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-019": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  },
  "REACT-020": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://github.com/ArnaudBarre/eslint-plugin-react-refresh",
  },
  "REACT-021": {
    confidence: "HIGH",
    requirements: ["AST", "TYPE_INFORMATION"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/reference/react/useState",
  },
  "REACT-022": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/reference/react/useEffect#fetching-data-with-effects",
  },
  "REACT-023": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://react.dev/reference/react/useEffect",
  },
  "REACT-024": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "REACT_NATIVE", "EXPO"],
    documentationUrl:
      "https://react.dev/reference/react/useState#updating-state-based-on-the-previous-state",
  },
  "TEST-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
    documentationUrl: "https://testing-library.com/docs/react-testing-library/intro/",
  },
  "IDEM-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "IDEM-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "IDEM-003": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "IDEM-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["TYPESCRIPT", "REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "MUTATION-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "RN-COR-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "RN-REA-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "RN-REA-002": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT_NATIVE", "EXPO"],
  },
  "REACT-025": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "REACT-026": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "STATE-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["REACT", "WEB", "REACT_NATIVE", "EXPO"],
  },
  "NG-MEM-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/ecosystem/rxjs-interop/take-until-destroyed",
  },
  "NG-RX-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://rxjs.dev/api/operators/switchMap",
  },
  "NG-SEC-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/best-practices/security#preventing-cross-site-scripting-xss",
  },
  "NG-SIG-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/errors/NG0600",
  },
  "NG-SIG-002": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/guide/components/inputs",
  },
  "NG-LIFE-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/guide/components/lifecycle",
  },
  "NG-PERF-001": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/guide/ssr",
  },
  "NG-TPL-001": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/guide/templates/control-flow#why-is-track-in-for-blocks-important",
  },
  "NG-TPL-002": {
    confidence: "MEDIUM",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/best-practices/runtime-performance",
  },
  "NG-TPL-003": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/best-practices/security#preventing-cross-site-scripting-xss",
  },
  "NG-TPL-004": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://owasp.org/www-community/attacks/Reverse_Tabnabbing",
  },
  "NG-TPL-005": {
    confidence: "HIGH",
    requirements: ["AST"],
    frameworks: ["ANGULAR"],
    documentationUrl: "https://angular.dev/guide/components",
  },
};

function metadataFor(rule: VerificationRule): RuleMetadata {
  const extra = METADATA[rule.id];
  if (!extra) throw new Error(`Rule ${rule.id} is missing registry metadata.`);
  return {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    category: rule.category,
    defaultSeverity: rule.defaultSeverity,
    cweId: rule.cweId,
    ...extra,
  };
}

export const REGISTERED_RULES: VerificationRule[] = [...IMPLEMENTED_RULES];
export const RULE_REGISTRY = new Map(
  REGISTERED_RULES.map((rule) => [rule.id, metadataFor(rule)]),
);

export function getRuleMetadata(ruleId: string): RuleMetadata | undefined {
  return RULE_REGISTRY.get(ruleId);
}

export function validateRuleRegistry(
  rules: VerificationRule[] = REGISTERED_RULES,
): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) errors.push(`Duplicate rule id: ${rule.id}`);
    ids.add(rule.id);
    if (!RULE_REGISTRY.has(rule.id))
      errors.push(`Missing metadata for rule: ${rule.id}`);
  }
  return errors;
}
