import { DomainError } from '../../../shared';
import {
  COMMAND_TYPES,
  type AdminCommand,
  type CommandType,
  type JsonObject,
} from '../domain/AdminCommand';
import type { CommandRequest } from '../ports/in/AdminCommands';
import type { OrderAdministration } from '../ports/out/OrderAdministration';
import type { ProductAdministration } from '../ports/out/ProductAdministration';
import { CancelOrderCommand, ChangeOrderStatusCommand } from './commands/orderCommands';
import {
  AdjustStockCommand,
  ChangeProductPriceCommand,
  SetProductActiveCommand,
} from './commands/productCommands';

function corrupt(field: string): DomainError {
  return new DomainError(
    `Parametrii comenzii din istoric nu au campul "${field}"`,
    'COMMAND_STATE_CORRUPT',
  );
}

function str(params: JsonObject, key: string): string {
  const value = params[key];
  if (typeof value !== 'string') throw corrupt(key);
  return value;
}

function num(params: JsonObject, key: string): number {
  const value = params[key];
  if (typeof value !== 'number') throw corrupt(key);
  return value;
}

function bool(params: JsonObject, key: string): boolean {
  const value = params[key];
  if (typeof value !== 'boolean') throw corrupt(key);
  return value;
}

/**
 * Construieste obiectele-comanda: dintr-o cerere noua sau, pentru anulare, din tipul si parametrii salvati in istoric.
 * Singurul loc care stie ce clasa corespunde fiecarui tip de comanda; invocatorul lucreaza doar cu `AdminCommand`.
 */
export class AdminCommandFactory {
  constructor(
    private readonly products: ProductAdministration,
    private readonly orders: OrderAdministration,
  ) {}

  fromRequest(request: CommandRequest): AdminCommand {
    switch (request.type) {
      case 'CHANGE_PRODUCT_PRICE':
        return new ChangeProductPriceCommand(this.products, request.productId, request.amount);
      case 'ADJUST_STOCK':
        return new AdjustStockCommand(this.products, request.productId, request.delta);
      case 'SET_PRODUCT_ACTIVE':
        return new SetProductActiveCommand(this.products, request.productId, request.active);
      case 'CANCEL_ORDER':
        return new CancelOrderCommand(this.orders, request.orderId);
      case 'CHANGE_ORDER_STATUS':
        return new ChangeOrderStatusCommand(this.orders, request.orderId, request.status);
    }
  }

  /** Reconstruieste comanda dintr-o inregistrare a istoricului (ca anularea sa mearga si dupa o repornire). */
  fromRecord(type: CommandType, params: JsonObject): AdminCommand {
    if (!COMMAND_TYPES.includes(type)) {
      throw new DomainError(`Tip de comanda necunoscut: ${type}`, 'COMMAND_STATE_CORRUPT');
    }
    switch (type) {
      case 'CHANGE_PRODUCT_PRICE':
        return this.fromRequest({
          type,
          productId: str(params, 'productId'),
          amount: num(params, 'amount'),
        });
      case 'ADJUST_STOCK':
        return this.fromRequest({
          type,
          productId: str(params, 'productId'),
          delta: num(params, 'delta'),
        });
      case 'SET_PRODUCT_ACTIVE':
        return this.fromRequest({
          type,
          productId: str(params, 'productId'),
          active: bool(params, 'active'),
        });
      case 'CANCEL_ORDER':
        return this.fromRequest({ type, orderId: str(params, 'orderId') });
      case 'CHANGE_ORDER_STATUS':
        return this.fromRequest({
          type,
          orderId: str(params, 'orderId'),
          status: str(params, 'status'),
        });
    }
  }
}
