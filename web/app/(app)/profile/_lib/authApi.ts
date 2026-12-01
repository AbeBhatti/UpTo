/**
 * Typed wrappers for the auth and verification routes (Abe's endpoints).
 * Shapes are exactly @upto/contracts — nothing is reshaped on the client.
 */
import type {
  ApiResponse,
  AuthResponse,
  ConfirmCodeRequest,
  ConfirmCodeResponse,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  DeleteAccountRequest,
  Me,
  SendCodeRequest,
  SendCodeResponse,
  SignInRequest,
  SignUpRequest,
  SwitchAccountRequest,
  UpdateProfileRequest,
} from "@upto/contracts";
import { call } from "../../create/_shared/api";

export const signUp = (body: SignUpRequest) => call<AuthResponse>("signUp", { body });
export const signIn = (body: SignInRequest) => call<AuthResponse>("signIn", { body });

/** Always ok for a well-formed email, whether or not an account uses it. */
export const forgotPassword = (body: ForgotPasswordRequest) => call<null>("forgotPassword", { body });
/** Sets the new password and signs this device in; every other session is signed out. */
export const resetPassword = (body: ResetPasswordRequest) => call<AuthResponse>("resetPassword", { body });

export const sendCode = (body: SendCodeRequest) => call<SendCodeResponse>("sendCode", { body });
export const confirmCode = (body: ConfirmCodeRequest): Promise<ApiResponse<ConfirmCodeResponse>> =>
  call<ConfirmCodeResponse>("confirmCode", { body });

/** The contract doesn't declare this response yet; AuthResponse is assumed. */
export const switchAccount = (body: SwitchAccountRequest) => call<AuthResponse>("switchAccount", { body });

/** GET /auth/me, unwrapped to the user. A 401 means signed out. */
export async function currentUser(): Promise<ApiResponse<Me>> {
  const res = await call<AuthResponse>("me");
  return res.ok ? { ok: true, data: res.data.user } : res;
}

/** PATCH /auth/me (WO-21): display name and avatar seed only. */
export const updateProfile = (body: UpdateProfileRequest) => call<AuthResponse>("updateMe", { body });

/** POST /auth/delete (WO-16): permanent; the server also ends the session. */
export const deleteAccount = (body: DeleteAccountRequest) => call<null>("deleteAccount", { body });

export const signOut = () => call<null>("signOut");
