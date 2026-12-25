const bcrypt = require('bcrypt');
const ROLE_LIST = require('../config/ROLE_LIST');
const User = require('../models/User');

/**
 * Get a user by ID.
 *
 * @async
 * @function
 * @param {import('express').Request} req - The Express request object.
 * @param {import('express').Response} res - The Express response object.
 * @returns {Promise<void>} Returns a response with the user data if found, 204 if not found, or an error message.
 */
const getUser = async (req, res) => {
    try {
        if(!req?.params?.id) {
            return res.status(400).json({message: 'ID is required'});
        }
        const user = await User.findOne({ _id: req.params.id}).exec();
        if(!user) {
            return res.sendStatus(204);
        }
        return res.status(200).json({data: user});
    } catch (e) {
        res.status(500).json({error: e.message});
    }
};

/**
 * Get all users.
 *
 * @async
 * @function
 * @param {import('express').Request} req - The Express request object.
 * @param {import('express').Response} res - The Express response object.
 * @returns {Promise<void>} Returns a response with all users, 204 if none found, or an error message.
 */
const getAllUsers = async (req, res) => {
    try {
        const users = await User.find().exec();
        if (!users) {
            return res.sendStatus(204);
        }
        res.status(200).json({ data: users });
    } catch (e) {
        res.status(500).json({error: e.message});
    }
};

/**
 * Update a user. A user can update their own account. An Admin can also update any non-Admin account.
 *
 * @async
 * @function
 * @param {import('express').Request} req - The Express request object.
 * @param {import('express').Response} res - The Express response object.
 * @returns {Promise<void>} Returns a response with updated user data, 204/400/403/409/500 status as applicable, or an error message.
 */
const updateUser = async (req, res) => {
    try {
        if(!req?.body?.id) {
            return res.status(400).json({message: 'ID is required'});
        }
        const { id, username, password } = req.body;
        if(typeof id !== 'string') {
            return res.status(400).json({message: 'ID must be a string'});
        }
        // Check access before the lookup, so that a 403 does not show if the ID exists.
        const isOwner = id === req.userId;
        const isAdmin = req.roles?.includes(ROLE_LIST.Admin);
        if(!isOwner && !isAdmin) {
            return res.sendStatus(403);
        }
        if(password && typeof password !== 'string') {
            return res.status(400).json({message: 'Password must be a string'});
        }
        const user = await User.findOne({ _id: id}).exec();
        if(!user) {
            return res.sendStatus(204);
        }
        if(user.roles.Admin && !isOwner) {
            return res.sendStatus(409);
        }
        if(username) {
            user.username = username;
        }
        if(password) {
            user.password = await bcrypt.hash(password, 10);
        }
        const result = await user.save();
        if(!result) {
            return res.sendStatus(500);
        }
        res.status(200).json({data: result});
    } catch (e) {
        res.status(500).json({error: e.message});
    }
};

/**
 * Delete a user by ID.
 *
 * @async
 * @function
 * @param {import('express').Request} req - The Express request object.
 * @param {import('express').Response} res - The Express response object.
 * @returns {Promise<void>} Returns a response with delete result, 204/500 status as applicable, or an error message.
 */
const deleteUser = async (req, res) => {
    try {
        if(!req?.params?.id) {
            return res.status(400).json({message: 'ID is required'});
        }
        const user = await User.findOne({ _id: req.params.id}).exec();
        if(!user) {
            return res.sendStatus(204);
        } 
        const result = await user.deleteOne();
        if(!result) {
            return res.sendStatus(500);
        }
        res.status(200).json({data: result});
    } catch (e) {
        res.status(500).json({error: e.message});
    }
};

module.exports = {
    getAllUsers,
    getUser,
    updateUser,
    deleteUser
}