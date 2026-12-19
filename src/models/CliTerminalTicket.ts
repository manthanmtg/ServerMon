import mongoose, { Schema, type Model, type InferSchemaType } from 'mongoose';

const schema = new Schema(
  {
    _id: { type: String, required: true },
    tokenName: { type: String, required: true },
    revision: { type: String, required: true },
    nodeId: String,
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { collection: 'cli_terminal_tickets' }
);

const CliTerminalTicket: Model<InferSchemaType<typeof schema>> =
  mongoose.models.CliTerminalTicket || mongoose.model('CliTerminalTicket', schema);
export default CliTerminalTicket;
