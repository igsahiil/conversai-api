import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';
import logger from '../utils/logger.js';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import UserMedia from '../models/UserMedia.js';
import Client from '../models/Client.js';
import TeamMember from '../models/TeamMember.js';

const execPromise = promisify(exec);

const UPLOAD_DIR = 'public/uploads';

const getClientIdForUser = async (user) => {
  if (!user) return null;
  const client = await Client.findOne({ userId: user._id });
  if (client) return client._id;
  const member = await TeamMember.findOne({ userId: user._id, status: 'accepted' });
  if (member) return member.clientId;
  return null;
};

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, file.fieldname + '-' + uniqueSuffix + ext);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = /jpeg|jpg|png|gif|pdf|mp4|mp3|ogg|wav|webm|webp|doc|docx|txt/;
  const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
  const mimetype = allowedTypes.test(file.mimetype);

  if (extname && mimetype) {
    return cb(null, true);
  } else {
    cb(new Error('Only images, videos, audio, and documents are allowed'));
  }
};

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter,
});

export const uploadSingle = upload.single('file');

export const uploadMultiple = upload.array('files', 5);

const processVideoForWhatsApp = async (filePath) => {
  const tempPath = filePath + '.temp.mp4';
  try {
    // 1. Check if the video has an audio stream
    const ffprobeCmd = `"${ffprobeStatic.path}" -v error -select_streams a -show_entries stream=codec_type -of csv=p=0 "${filePath}"`;
    let hasAudio = false;
    try {
      const { stdout } = await execPromise(ffprobeCmd);
      if (stdout.trim().includes('audio')) {
        hasAudio = true;
      }
    } catch (probeErr) {
      logger.error(`Error probing video audio: ${probeErr.message}`);
    }

    // 2. Build the ffmpeg command
    let ffmpegCmd;
    if (hasAudio) {
      ffmpegCmd = `"${ffmpegPath}" -y -i "${filePath}" -c:v libx264 -profile:v main -pix_fmt yuv420p -c:a aac -movflags +faststart "${tempPath}"`;
    } else {
      ffmpegCmd = `"${ffmpegPath}" -y -f lavfi -i anullsrc=channel_layout=stereo:sample_rate=44100 -i "${filePath}" -c:v libx264 -profile:v main -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart "${tempPath}"`;
    }

    logger.info(`Running ffmpeg: ${ffmpegCmd}`);
    await execPromise(ffmpegCmd);

    // 3. Replace original file with the processed one
    if (fs.existsSync(tempPath)) {
      const stats = fs.statSync(tempPath);
      if (stats.size > 0) {
        fs.unlinkSync(filePath);
        fs.renameSync(tempPath, filePath);
        logger.info(`Successfully optimized video for WhatsApp: ${filePath}`);
      } else {
        throw new Error('Processed video file is empty');
      }
    } else {
      throw new Error('Processed video file does not exist');
    }
  } catch (err) {
    logger.error(`Failed to process video with ffmpeg: ${err.message}`);
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch (e) {}
    }
  }
};

export const uploadFile = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded',
      });
    }

    if (req.file.mimetype.startsWith('video/')) {
      const filePath = path.join(UPLOAD_DIR, req.file.filename);
      await processVideoForWhatsApp(filePath);
      try {
        const stats = fs.statSync(filePath);
        req.file.size = stats.size;
      } catch (e) {}
    }

    const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const fileUrl = `${baseUrl}/uploads/${req.file.filename}`;

    if (req.user) {
      const resolvedClientId = req.body.clientId || req.query.clientId || await getClientIdForUser(req.user);
      if (resolvedClientId) {
        await UserMedia.create({
          userId: req.user._id,
          clientId: resolvedClientId,
          filename: req.file.filename,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          size: req.file.size,
          url: fileUrl,
        });
      }
    }

    res.status(200).json({
      success: true,
      message: 'File uploaded successfully',
      data: {
        filename: req.file.filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
        url: fileUrl,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'File upload failed',
      error: error.message,
    });
  }
};

export const uploadFiles = async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No files uploaded',
      });
    }

    for (const file of req.files) {
      if (file.mimetype.startsWith('video/')) {
        const filePath = path.join(UPLOAD_DIR, file.filename);
        await processVideoForWhatsApp(filePath);
        try {
          const stats = fs.statSync(filePath);
          file.size = stats.size;
        } catch (e) {}
      }
    }

    const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
    const files = req.files.map((file) => ({
      filename: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      url: `${baseUrl}/uploads/${file.filename}`,
    }));

    if (req.user) {
      const resolvedClientId = req.body.clientId || req.query.clientId || await getClientIdForUser(req.user);
      if (resolvedClientId) {
        for (const file of files) {
          await UserMedia.create({
            userId: req.user._id,
            clientId: resolvedClientId,
            filename: file.filename,
            originalName: file.originalName || file.originalName,
            mimeType: file.mimeType || file.mimeType,
            size: file.size,
            url: file.url,
          });
        }
      }
    }

    res.status(200).json({
      success: false,
      message: 'Files uploaded successfully',
      data: { files, count: files.length },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'File upload failed',
      error: error.message,
    });
  }
};

export const deleteFile = async (req, res) => {
  try {
    const { filename } = req.params;
    const filePath = path.join(UPLOAD_DIR, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        success: false,
        message: 'File not found',
      });
    }

    fs.unlinkSync(filePath);

    res.status(200).json({
      success: true,
      message: 'File deleted successfully',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete file',
      error: error.message,
    });
  }
};

export const getUserMedia = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const mediaList = await UserMedia.find({ userId: req.user._id }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      data: mediaList,
    });
  } catch (error) {
    logger.error(`Get user media error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve media library',
      error: error.message,
    });
  }
};

export const deleteUserMedia = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;
    const media = await UserMedia.findById(id);

    if (!media) {
      return res.status(404).json({
        success: false,
        message: 'Media file not found in library',
      });
    }

    // Verify ownership
    if (media.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this media',
      });
    }

    // Delete from disk
    const filePath = path.join(UPLOAD_DIR, media.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Delete from database
    await UserMedia.findByIdAndDelete(id);

    res.status(200).json({
      success: true,
      message: 'Media deleted successfully from library',
    });
  } catch (error) {
    logger.error(`Delete user media error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Failed to delete media',
      error: error.message,
    });
  }
};

export default {
  uploadSingle,
  uploadMultiple,
  uploadFile,
  uploadFiles,
  deleteFile,
  getUserMedia,
  deleteUserMedia,
};
