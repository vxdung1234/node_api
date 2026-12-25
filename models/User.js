const mongoose = require('mongoose');
const Schema = mongoose.Schema;

// Every JSON response goes through toJSON, so secrets cannot leak from a controller.
const removeSecrets = (doc, ret) => {
    delete ret.password;
    delete ret.refreshToken;
    return ret;
};

const userSchema = new Schema({
    username: {
        type: String,
        unique: true,
        required: true
    },
    password: {
        type: String,
        required: true
    },
    roles: {
        User: {
            type: Number,
            default: 2001
        },
        Editor: Number,
        Admin: Number
    },
    refreshToken: String
}, {
    toJSON: { transform: removeSecrets }
});

module.exports = mongoose.model('User', userSchema);