import { WorkingHours, WhatsappWaba } from '../models/index.js';
import mongoose from 'mongoose';
import { validateWorkingHours } from '../utils/working-hours.js';

const getOwnedWaba = async (wabaId, ownerId) => WhatsappWaba.findOne({
    _id: wabaId,
    user_id: ownerId,
    deleted_at: null
}).select('_id').lean();

const ensureOwnedWaba = async (req, res, wabaId) => {
    if (!mongoose.Types.ObjectId.isValid(wabaId)) {
        res.status(400).json({ success: false, message: 'Invalid waba_id' });
        return null;
    }

    const ownerId = req.user?.owner_id || req.user?.id;
    const waba = ownerId ? await getOwnedWaba(wabaId, ownerId) : null;
    if (!waba) {
        res.status(403).json({ success: false, message: 'You do not have access to this WhatsApp account' });
        return null;
    }

    return { waba, ownerId };
};

export const upsertWorkingHours = async (req, res) => {
    try {
        const { waba_id, is_holiday_mode, timezone, ...days } = req.body;

        if (!waba_id) {
            return res.status(400).json({ success: false, message: 'waba_id is required' });
        }
        const ownership = await ensureOwnedWaba(req, res, waba_id);
        if (!ownership) return;

        const validationError = validateWorkingHours({ timezone, ...days });
        if (validationError) {
            return res.status(400).json({ success: false, message: validationError });
        }

        const payload = {
            user_id: ownership.ownerId,
            waba_id,
            is_holiday_mode: is_holiday_mode ?? false,
        };
        // Only change the timezone when one is sent, so older clients don't clear it.
        if (timezone !== undefined) payload.timezone = timezone || null;

        const weekDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        weekDays.forEach(day => {
            if (days[day]) {
                payload[day] = days[day];
            }
        });

        const workingHours = await WorkingHours.findOneAndUpdate(
            { waba_id },
            { $set: payload },
            { returnDocument: 'after', upsert: true, runValidators: true }
        );

        return res.status(200).json({
            success: true,
            message: 'Working hours successfully updated',
            data: workingHours
        });
    } catch (error) {
        console.error('Error in upsertWorkingHours:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update working hours',
            error: error.message
        });
    }
};

export const getWorkingHoursByWaba = async (req, res) => {
    try {
        const { waba_id } = req.params;

        const ownership = await ensureOwnedWaba(req, res, waba_id);
        if (!ownership) return;

        const workingHours = await WorkingHours.findOne({ waba_id }).lean();

        if (!workingHours) {
            return res.status(404).json({
                success: false,
                message: 'Working hours not found for this WABA'
            });
        }

        return res.status(200).json({
            success: true,
            data: workingHours
        });
    } catch (error) {
        console.error('Error in getWorkingHoursByWaba:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch working hours',
            error: error.message
        });
    }
};

export const deleteWorkingHours = async (req, res) => {
    try {
        const { waba_id } = req.params;

        const ownership = await ensureOwnedWaba(req, res, waba_id);
        if (!ownership) return;

        const result = await WorkingHours.findOneAndDelete({ waba_id });

        if (!result) {
            return res.status(404).json({ success: false, message: 'Working hours not found' });
        }

        return res.status(200).json({
            success: true,
            message: 'Working hours deleted successfully'
        });
    } catch (error) {
        console.error('Error in deleteWorkingHours:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to delete working hours',
            error: error.message
        });
    }
};

export default {
    upsertWorkingHours,
    getWorkingHoursByWaba,
    deleteWorkingHours
};
