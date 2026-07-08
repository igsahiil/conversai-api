import ContactRequest from '../models/ContactRequest.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

// Public: Submit a contact request
export const submitContactRequest = async (req, res, next) => {
  try {
    const { name, email, subject, message } = req.body;

    if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, subject, and message are required',
      });
    }

    const contactRequest = await ContactRequest.create({
      name: name.trim(),
      email: email.trim(),
      subject: subject.trim(),
      message: message.trim(),
    });

    send(res, contactRequest, 201);
  } catch (error) {
    next(error);
  }
};

// Admin: List all contact requests
export const listContactRequests = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
    const skip = (page - 1) * limit;

    const query = {};
    if (req.query.status) {
      query.status = req.query.status;
    }

    const [requests, total] = await Promise.all([
      ContactRequest.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      ContactRequest.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: requests,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
};

// Admin: Update contact request status / notes
export const updateContactRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;

    const request = await ContactRequest.findById(id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Contact request not found',
      });
    }

    if (status) request.status = status;
    if (typeof notes !== 'undefined') request.notes = notes;

    await request.save();
    send(res, request);
  } catch (error) {
    next(error);
  }
};

// Admin: Delete a contact request
export const deleteContactRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const request = await ContactRequest.findByIdAndDelete(id);
    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'Contact request not found',
      });
    }
    send(res, { id });
  } catch (error) {
    next(error);
  }
};
