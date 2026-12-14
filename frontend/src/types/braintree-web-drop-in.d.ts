declare module 'braintree-web-drop-in' {
  export interface BraintreePaymentMethodPayload {
    nonce: string;
    type: string;
    deviceData?: string;
    details?: Record<string, unknown>;
  }

  export interface BraintreeDropinInstance {
    requestPaymentMethod(): Promise<BraintreePaymentMethodPayload>;
    isPaymentMethodRequestable(): boolean;
    clearSelectedPaymentMethod(): void;
    on(
      event:
        | 'paymentMethodRequestable'
        | 'noPaymentMethodRequestable'
        | 'paymentOptionSelected',
      callback: (payload?: unknown) => void
    ): void;
    teardown(): Promise<void>;
  }

  export interface BraintreeDropinCreateOptions {
    authorization: string;
    container: HTMLElement | string;
    locale?: string;
    paymentOptionPriority?: Array<'card' | 'paypal' | 'paypalCredit' | 'venmo'>;
    card?: {
      cardholderName?: {
        required?: boolean;
      };
    };
    paypal?: {
      flow: 'checkout' | 'vault';
      amount?: string;
      currency?: string;
    };
  }

  const dropin: {
    create(options: BraintreeDropinCreateOptions): Promise<BraintreeDropinInstance>;
  };
  export default dropin;
}

declare module 'braintree-web-drop-in/dropin.css' {
  const css: string;
  export default css;
}
