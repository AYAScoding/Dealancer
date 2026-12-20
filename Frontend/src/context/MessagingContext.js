import { createContext } from "react";

export const MessagingContext = createContext({ photo: "", unread: 0, refreshUnread: () => {} });
